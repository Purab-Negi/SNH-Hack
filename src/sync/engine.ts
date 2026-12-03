/**
 * Client sync engine.
 *
 *   view = confirmed (server log replayed up to lastSeq) ⊕ outbox (optimistic local ops)
 *
 * - Every write becomes an op stamped with a hybrid logical clock and appended to
 *   a durable outbox in IndexedDB *before* anything else happens, so a crash,
 *   tab close or network drop can't lose it.
 * - While offline the outbox compacts (only the latest value per path is kept).
 * - On reconnect the device sends `lastSeq`, receives everything it missed, then
 *   replays its outbox. The server dedupes by op id, so resending is always safe.
 */
import { Clock } from '../../shared/hlc.ts';
import {
  accessOf,
  deepEqual,
  layerOf,
  type ClientMsg,
  type ClientOp,
  type Conflict,
  type Layer,
  type Presence,
  type Reg,
  type Access,
  type DeniedReason,
  type ServerMsg,
  type ServerOp,
} from '../../shared/protocol.ts';
import { openKV, type KV } from './idb.ts';

export interface Me {
  ws: string;
  device: string;
  user: string;
  name: string;
  kind: string;
}

export type Status = 'offline' | 'connecting' | 'online';

type PendingOp = ClientOp & { sent?: boolean; queuedAt: number };

export interface SetOpts {
  /** Count this write as user activity (drives cross-device handoff). Default true. */
  activity?: boolean;
  /** Record document edits in the undo history. Default true. */
  history?: boolean;
}

export type WriteHook = (path: string, before: unknown, after: unknown, opts: SetOpts) => void;

export interface BootInfo {
  mode: 'local' | 'replay' | 'snapshot';
  /** ops replayed during catch-up */
  replayed?: number;
  /** registers received in a snapshot */
  registers?: number;
  /** size of the log the snapshot replaced */
  logOps?: number;
}

type EngineEvent =
  | { type: 'ready' }
  /** Caught up with the server (after every connect). */
  | { type: 'synced' }
  | { type: 'conflict'; conflict: Conflict }
  | { type: 'reject'; op: ClientOp; reason: string }
  | { type: 'reconnected'; replayed: number; offlineMs: number }
  | { type: 'reset' }
  /** Live ops confirmed by the server (after catch-up), for visualisation. */
  | { type: 'ops'; ops: ServerOp[] }
  /** Local ops just sent to the server. */
  | { type: 'sent'; ops: ClientOp[] }
  /** What other devices changed while this one was away (first catch-up only). */
  | { type: 'away'; ops: ServerOp[]; since: number }
  /** This device was signed out remotely; local state has been erased. */
  | { type: 'revoked'; by: string }
  | { type: 'denied'; reason: DeniedReason; message: string };

export class Engine {
  me: Me;
  confirmed = new Map<string, Reg>();
  view = new Map<string, Reg>();
  pending: PendingOp[] = [];
  lastSeq = 0;
  status: Status = 'offline';
  netEnabled = true;
  presence: Presence[] = [];
  feed: ServerOp[] = [];
  rejected: { op: ClientOp; reason: string; at: number }[] = [];
  caughtUp = false;
  ready = false;
  /** When this tab lost its connection; null until it has been online once (a first connect is not a "reconnect"). */
  offlineSince: number | null = null;
  private wasOnline = false;
  version = 0;
  clock: Clock;
  /** Per-tab id: tabs of one device share state but must never mint the same op id. */
  readonly tabId: string;
  boot: BootInfo = { mode: 'local' };
  /** Log position and time this device last saw, before this session started. */
  bootSeq = 0;
  lastVisitAt = 0;
  awayOps: ServerOp[] = [];
  revoked: string | null = null;
  /** Set when the server refused this connection (signed out, or no access). */
  denied: { reason: DeniedReason; message: string } | null = null;
  private channel: BroadcastChannel | null = null;
  private tabs = new Map<string, number>();
  private acked = new Set<string>();
  awayReported = false;
  private hooks = new Set<WriteHook>();

  private kv: KV | null = null;
  private sock: WebSocket | null = null;
  private listeners = new Set<() => void>();
  private evListeners = new Set<(e: EngineEvent) => void>();
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private snapTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retries = 0;
  private lastActivity = 0;
  private crashing = false;

  constructor(me: Me) {
    this.me = me;
    let tab = '';
    try {
      tab = sessionStorage.getItem(`continuum.tab.${me.device}`) ?? '';
      if (!tab) {
        tab = Math.random().toString(36).slice(2, 6);
        sessionStorage.setItem(`continuum.tab.${me.device}`, tab);
      }
    } catch {
      tab = Math.random().toString(36).slice(2, 6);
    }
    this.tabId = tab;
    this.clock = new Clock(`${me.device}-${tab}`);
    // A simulated outage survives a crash/reload, like a real one would.
    try {
      this.netEnabled = sessionStorage.getItem(`continuum.net.${me.device}`) !== 'off';
    } catch {
      /* storage unavailable */
    }
  }

  // ---------- React integration ----------
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  getVersion = () => this.version;
  private emit(): void {
    this.version++;
    for (const l of this.listeners) l();
  }
  onEvent(fn: (e: EngineEvent) => void): () => void {
    this.evListeners.add(fn);
    return () => this.evListeners.delete(fn);
  }
  private fire(e: EngineEvent): void {
    for (const l of this.evListeners) l(e);
  }
  whenReady(fn: () => void): () => void {
    if (this.ready) {
      fn();
      return () => {};
    }
    return this.onEvent((e) => e.type === 'ready' && fn());
  }

  /** Observe local writes (used by the cross-device undo history). */
  onLocalWrite(fn: WriteHook): () => void {
    this.hooks.add(fn);
    return () => this.hooks.delete(fn);
  }

  /** Open tabs of this device (including this one). */
  tabCount(): number {
    const now = Date.now();
    let n = 1;
    for (const [id, at] of this.tabs) if (id !== this.tabId && now - at < 7000) n++;
    return n;
  }

  // ---------- reads ----------
  get<T = unknown>(path: string): T | undefined {
    const v = this.view.get(path)?.value;
    return (v === null ? undefined : v) as T | undefined;
  }
  reg(path: string): Reg | undefined {
    return this.view.get(path);
  }
  keys(prefix: string): string[] {
    const out: string[] = [];
    for (const k of this.view.keys()) if (k.startsWith(prefix)) out.push(k);
    return out;
  }
  sp(key: string, device = this.me.device): string {
    return `sess/${device}/${key}`;
  }
  up(key: string): string {
    return `user/${this.me.user}/${key}`;
  }
  sess<T = unknown>(key: string): T | undefined {
    return this.get<T>(this.sp(key));
  }
  role(user = this.me.user): Access {
    return accessOf((p) => this.get(p), user);
  }
  canEdit(): boolean {
    const r = this.role();
    return r !== 'viewer' && r !== 'none';
  }
  isOnline(device: string): boolean {
    return this.presence.some((p) => p.device === device);
  }
  layerCounts(): Record<Layer, number> {
    const c: Record<Layer, number> = { doc: 0, user: 0, session: 0, system: 0 };
    for (const k of this.view.keys()) c[layerOf(k)]++;
    return c;
  }

  // ---------- writes ----------
  set(path: string, value: unknown, opts: SetOpts = {}): void {
    if (this.revoked) return;
    const before = this.view.get(path)?.value ?? null;
    if (deepEqual(before, value ?? null)) return;
    if (layerOf(path) === 'doc') for (const h of this.hooks) h(path, before, value ?? null, opts);
    this.write(path, value ?? null);
    if (opts.activity !== false) this.touch(false);
    this.afterLocal();
  }
  setSess(key: string, value: unknown, opts?: SetOpts): void {
    this.set(this.sp(key), value, opts);
  }
  /** Mark this device as the most recently active one for its user. */
  touch(commit = true): void {
    const now = Date.now();
    // Throttled: it's a hint for "which device were you on last", not worth a log entry per keystroke.
    if (commit || now - this.lastActivity > 10_000) {
      this.lastActivity = now;
      this.write(this.sp('at'), now);
      if (commit) this.afterLocal();
    }
  }

  private write(path: string, value: unknown): void {
    const hlc = this.clock.now();
    const op: PendingOp = {
      id: hlc,
      device: this.me.device,
      user: this.me.user,
      hlc,
      path,
      value,
      seenSeq: this.lastSeq,
      queuedAt: Date.now(),
    };
    // Outbox compaction: an unsent op for the same path is superseded.
    const i = this.pending.findIndex((p) => p.path === path && !p.sent);
    if (i >= 0) this.pending.splice(i, 1);
    this.pending.push(op);
    this.refresh(path);
    // Other tabs of this device see the op instantly, even with no network.
    this.channel?.postMessage({ kind: 'op', op: { ...op, sent: false } });
  }

  private afterLocal(): void {
    this.persistPending();
    this.scheduleFlush();
    this.emit();
  }

  private refresh(path: string): void {
    let best: PendingOp | null = null;
    for (const p of this.pending) if (p.path === path && (!best || p.hlc > best.hlc)) best = p;
    if (best) {
      this.view.set(path, { value: best.value, hlc: best.hlc, device: best.device, user: best.user, seq: 0, pending: true });
      return;
    }
    const c = this.confirmed.get(path);
    if (c) this.view.set(path, c);
    else this.view.delete(path);
  }

  private rebuildView(): void {
    this.view = new Map(this.confirmed);
    for (const p of this.pending) this.refresh(p.path);
  }

  // ---------- lifecycle ----------
  async init(): Promise<void> {
    this.kv = await openKV(`continuum:${this.me.ws}:${this.me.user}:${this.me.device}`);
    const snap = await this.kv.get<{ lastSeq: number; entries: [string, Reg][] }>('snapshot');
    if (snap) {
      this.lastSeq = snap.lastSeq;
      this.confirmed = new Map(snap.entries);
    }
    this.pending = (await this.kv.get<PendingOp[]>('pending')) ?? [];
    const hlc = await this.kv.get<string>('hlc');
    if (hlc) this.clock.recv(hlc);
    this.rebuildView();
    this.bootSeq = this.lastSeq;
    this.lastVisitAt = this.sess<number>('at') ?? 0;
    this.openChannel();

    // Identity is state too — but writing it is not "activity".
    for (const [k, v] of [
      ['name', this.me.name],
      ['kind', this.me.kind],
      ['user', this.me.user],
    ] as const) {
      if (this.sess(k) !== v) this.write(this.sp(k), v);
    }
    this.persistPending();

    window.addEventListener('online', () => this.connect());
    window.addEventListener('offline', () => this.drop());
    window.addEventListener('pagehide', () => !this.crashing && this.persistSnapshot());

    this.connect();
    // If the network is unavailable, boot from local state after a short grace period.
    setTimeout(() => this.markReady(), 1500);
  }

  private openChannel(): void {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(`continuum:${this.me.ws}:${this.me.device}`);
    this.channel = ch;
    ch.onmessage = (e: MessageEvent<{ kind: string; op?: PendingOp; tab?: string }>) => {
      const m = e.data;
      if (m.tab) this.tabs.set(m.tab, Date.now());
      if (m.kind !== 'op' || !m.op) return;
      const op = m.op;
      if (this.acked.has(op.id) || this.pending.some((p) => p.id === op.id)) return;
      this.clock.recv(op.hlc);
      this.pending.push({ ...op, sent: false });
      this.refresh(op.path);
      this.persistPending();
      this.scheduleFlush(); // duplicates across tabs are fine: the server dedupes by id
      this.emit();
    };
    const ping = () => ch.postMessage({ kind: 'ping', tab: this.tabId });
    ping();
    setInterval(ping, 3000);
    window.addEventListener('pagehide', () => ch.postMessage({ kind: 'bye', tab: this.tabId }));
  }

  private markReady(): void {
    if (this.ready) return;
    this.ready = true;
    this.fire({ type: 'ready' });
    this.emit();
  }

  setNetwork(on: boolean): void {
    this.netEnabled = on;
    try {
      sessionStorage.setItem(`continuum.net.${this.me.device}`, on ? 'on' : 'off');
    } catch {
      /* storage unavailable */
    }
    if (on) this.connect();
    else this.drop();
    this.emit();
  }

  private drop(): void {
    const s = this.sock;
    this.sock = null;
    s?.close();
    this.onDisconnected();
  }

  private onDisconnected(): void {
    for (const p of this.pending) p.sent = false;
    this.caughtUp = false;
    if (this.wasOnline) this.offlineSince ??= Date.now();
    this.status = 'offline';
    this.emit();
  }

  connect(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.sock || this.revoked || this.denied) return;
    if (!this.netEnabled || !navigator.onLine) {
      this.status = 'offline';
      this.emit();
      return;
    }
    this.status = 'connecting';
    this.emit();
    const proto = location.protocol === 'https:' ? 'wss' : 'ws';
    const sock = new WebSocket(`${proto}://${location.host}/sync`);
    this.sock = sock;
    sock.onopen = () => {
      this.retries = 0;
      const { ws, device, user, name, kind } = this.me;
      this.send({ t: 'hello', ws, device, user, name, kind, lastSeq: this.lastSeq });
      for (const p of this.pending) p.sent = false;
      this.flush();
    };
    sock.onmessage = (e) => this.onMessage(JSON.parse(String(e.data)) as ServerMsg);
    sock.onclose = () => {
      if (this.sock !== sock) return;
      this.sock = null;
      this.onDisconnected();
      if (this.netEnabled) {
        const delay = Math.min(5000, 400 * 2 ** this.retries++);
        this.retryTimer = setTimeout(() => this.connect(), delay);
      }
    };
    sock.onerror = () => sock.close();
  }

  private send(msg: ClientMsg): void {
    if (this.sock?.readyState === WebSocket.OPEN) this.sock.send(JSON.stringify(msg));
  }

  private scheduleFlush(): void {
    if (this.flushTimer) return;
    this.flushTimer = setTimeout(() => {
      this.flushTimer = null;
      this.flush();
    }, 60);
  }

  private flush(): void {
    if (this.sock?.readyState !== WebSocket.OPEN) return;
    const batch = this.pending.filter((p) => !p.sent);
    if (!batch.length) return;
    for (const p of batch) p.sent = true;
    const ops = batch.map(({ sent: _s, queuedAt: _q, ...op }) => op);
    this.send({ t: 'ops', ops });
    this.fire({ type: 'sent', ops });
  }

  private onMessage(m: ServerMsg): void {
    switch (m.t) {
      case 'welcome':
        if (m.reset) {
          this.confirmed.clear();
          this.lastSeq = 0;
          this.rebuildView();
          this.fire({ type: 'reset' });
        }
        break;
      case 'ops':
        if (!this.caughtUp) {
          this.boot = { mode: 'replay', replayed: (this.boot.replayed ?? 0) + m.ops.length };
        }
        this.ingest(m.ops);
        break;
      case 'snapshot':
        this.confirmed = new Map(m.entries);
        this.lastSeq = m.seq;
        this.rebuildView();
        this.boot = { mode: 'snapshot', registers: m.entries.length, logOps: m.logOps };
        this.persistSnapshot();
        break;
      case 'revoked':
        void this.onRevoked(m.by);
        return;
      case 'denied':
        // Not signed in (or no access): stop retrying. Local work stays queued until sign-in.
        this.denied = { reason: m.reason, message: m.message };
        this.status = 'offline';
        this.fire({ type: 'denied', reason: m.reason, message: m.message });
        this.emit();
        return;
      case 'caughtUp': {
        // Ops other people's private drafts produced are never sent here, so jump past them.
        this.lastSeq = Math.max(this.lastSeq, m.seq);
        if (!this.awayReported && this.bootSeq > 0) {
          this.awayReported = true;
          if (this.awayOps.length) this.fire({ type: 'away', ops: this.awayOps, since: this.lastVisitAt });
        }
        this.caughtUp = true;
        this.status = 'online';
        const offlineMs = this.offlineSince ? Date.now() - this.offlineSince : 0;
        const replayed = this.pending.length;
        this.offlineSince = null;
        const firstConnect = !this.wasOnline;
        this.wasOnline = true;
        if (this.ready && replayed > 0 && !firstConnect) this.fire({ type: 'reconnected', replayed, offlineMs });
        this.markReady();
        this.fire({ type: 'synced' });
        break;
      }
      case 'reject':
        this.onReject(m.op, m.reason);
        break;
      case 'presence':
        this.presence = m.devices;
        break;
    }
    this.emit();
  }

  private ingest(ops: ServerOp[]): void {
    for (const op of ops) {
      if (op.seq <= this.lastSeq) continue;
      this.lastSeq = op.seq;
      this.clock.recv(op.rhlc ?? op.hlc);
      if (op.applied) {
        this.confirmed.set(op.path, {
          value: op.value,
          hlc: op.rhlc ?? op.hlc,
          device: op.device,
          user: op.user,
          seq: op.seq,
        });
      }
      if (
        !this.caughtUp &&
        this.bootSeq > 0 &&
        op.device !== this.me.device &&
        op.device !== 'server' &&
        layerOf(op.path) === 'doc'
      )
        if (this.awayOps.length < 5000) this.awayOps.push(op);
      this.acked.add(op.id);
      if (this.acked.size > 2000) this.acked = new Set([...this.acked].slice(-1000));
      for (let i = this.pending.length - 1; i >= 0; i--) if (this.pending[i].id === op.id) this.pending.splice(i, 1);
      this.refresh(op.path);
      this.feed.push(op);
      if (this.caughtUp && op.device === 'server' && op.path.startsWith('conf/')) {
        const c = op.value as Conflict;
        if (c.status !== 'resolved') this.fire({ type: 'conflict', conflict: c });
      }
    }
    if (this.feed.length > 400) this.feed.splice(0, this.feed.length - 400);
    if (this.caughtUp) this.fire({ type: 'ops', ops });
    this.persistPending();
    this.scheduleSnapshot();
  }

  private onReject(op: ClientOp, reason: string): void {
    const i = this.pending.findIndex((p) => p.id === op.id);
    // Rescue our own copy: the server never echoes back the payload of an op it could not parse.
    const mine = i >= 0 ? this.pending.splice(i, 1)[0] : undefined;
    if (mine) op = { ...op, path: mine.path, value: mine.value };
    this.refresh(op.path);
    this.rejected.push({ op, reason, at: Date.now() });
    // Nothing is lost: a rejected change is rescued into the author's own drafts.
    if (layerOf(op.path) === 'doc') {
      this.write(this.up(`rescued/${op.id}`), { path: op.path, value: op.value, reason, at: Date.now() });
      this.afterLocal();
    }
    this.fire({ type: 'reject', op, reason });
  }

  private async onRevoked(by: string): Promise<void> {
    this.revoked = by;
    this.netEnabled = false;
    const s = this.sock;
    this.sock = null;
    s?.close();
    // Erase everything this device knew: drafts, outbox, cached document.
    this.pending = [];
    this.confirmed.clear();
    this.view.clear();
    await this.kv?.clear();
    this.status = 'offline';
    this.fire({ type: 'revoked', by });
    this.emit();
  }

  /** After signing back in: reconnect and replay whatever was queued meanwhile. */
  resumeAfterSignIn(): void {
    this.denied = null;
    this.retries = 0;
    this.connect();
  }

  /** Sign another device out. It erases its local state the moment it next connects. */
  revokeDevice(device: string): void {
    this.set(`revoked/${device}`, { by: this.me.name, at: Date.now() });
  }

  // ---------- persistence ----------
  private persistPending(): void {
    if (this.revoked) return;
    void this.kv?.set(
      'pending',
      this.pending.map(({ sent: _s, ...p }) => p),
    );
    void this.kv?.set('hlc', this.clock.peek());
  }
  private scheduleSnapshot(): void {
    if (this.snapTimer) return;
    this.snapTimer = setTimeout(() => {
      this.snapTimer = null;
      this.persistSnapshot();
    }, 300);
  }
  private persistSnapshot(): void {
    if (this.revoked) return;
    void this.kv?.set('snapshot', { lastSeq: this.lastSeq, entries: [...this.confirmed] });
  }

  async fetchLog(): Promise<ServerOp[]> {
    const r = await fetch(`/api/log?ws=${encodeURIComponent(this.me.ws)}`);
    if (!r.ok) throw new Error('log unavailable');
    return (await r.json()) as ServerOp[];
  }

  /** Wipe the workspace on the server and this device. Returns false if the server refuses. */
  async resetEverything(): Promise<boolean> {
    const r = await fetch(`/api/reset?ws=${encodeURIComponent(this.me.ws)}`, { method: 'POST' }).catch(() => null);
    if (!r?.ok) return false;
    await this.kv?.clear();
    location.reload();
    return true;
  }

  /** Simulated crash: reload immediately without any graceful save. */
  crash(): void {
    this.crashing = true;
    location.reload();
  }
}
