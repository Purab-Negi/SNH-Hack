/**
 * Continuum sync server.
 *
 * The server is the sequencer: it gives every op a global sequence number,
 * appends it to an event log on disk (JSONL), detects concurrent edits, and
 * relays the result to every device. Clients replay the same log, so every
 * replica ends up with identical state.
 */
import { WebSocketServer, type WebSocket } from 'ws';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { Clock, isFromFuture } from '../shared/hlc.ts';
import { INTERVAL_MS, fetchSource, previewSource } from './sources.ts';
import { LIMITS, isAllowedOrigin, parseClientMsg, rateLimiter } from './validate.ts';
import {
  deepEqual,
  layerOf,
  merge3,
  type ClientOp,
  type Conflict,
  type Party,
  type Presence,
  type Reg,
  type Role,
  type ServerMsg,
  type SourceConfig,
  type SourceData,
  type ServerOp,
} from '../shared/protocol.ts';

/** Unsaved per-person drafts: user/<user>/draft/<widget>/<field>. */
const DRAFT = /^user\/([^/]+)\/draft\//;

const REFRESH_COOLDOWN_MS = 10_000;

const isConflict = (v: unknown): v is Conflict =>
  !!v && typeof v === 'object' && typeof (v as Conflict).id === 'string' && typeof (v as Conflict).path === 'string';

const DATA_DIR = process.env.CONTINUUM_DATA ?? path.resolve(process.cwd(), 'data');

// Dev-server restarts re-import this module; stop the previous instance's pollers so
// there is only ever one writer per workspace log.
const G = globalThis as { __continuumTimers?: ReturnType<typeof setInterval>[] };
for (const t of G.__continuumTimers ?? []) clearInterval(t);
G.__continuumTimers = [];

interface Hist {
  seq: number;
  value: unknown;
  device: string;
}

interface Client {
  sock: WebSocket;
  info?: Presence;
}

export interface SubmitResult {
  out: ServerOp[];
  reject?: string;
}

export class Workspace {
  readonly id: string;
  readonly file: string;
  ops: ServerOp[] = [];
  state = new Map<string, Reg>();
  private hist = new Map<string, Hist[]>();
  private ids = new Set<string>();
  private clock = new Clock('server');
  clients = new Set<Client>();
  private seedKind: 'live' | 'sample';
  private live = false;
  private fetching = new Set<string>();
  private lastTry = new Map<string, number>();

  constructor(id: string, dir = DATA_DIR, seed: 'live' | 'sample' = 'live') {
    this.id = id;
    this.seedKind = seed;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `${id}.jsonl`);
    this.load();
  }

  get seq(): number {
    return this.ops.length;
  }

  private load(): void {
    this.ops = [];
    this.state.clear();
    this.hist.clear();
    this.ids.clear();
    if (fs.existsSync(this.file)) {
      for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          this.index(JSON.parse(line) as ServerOp);
        } catch {
          /* skip a torn final line after a crash */
        }
      }
    }
    if (this.ops.length === 0) this.seed();
  }

  reset(): void {
    if (fs.existsSync(this.file)) fs.rmSync(this.file);
    this.load();
    this.lastTry.clear();
    if (this.live) setImmediate(() => void this.poll());
    for (const c of this.clients) c.sock.close(4000, 'reset');
  }

  private index(op: ServerOp): void {
    this.ops.push(op);
    this.ids.add(op.id);
    this.clock.recv(op.rhlc ?? op.hlc);
    if (!op.applied) return;
    this.state.set(op.path, { value: op.value, hlc: op.rhlc ?? op.hlc, device: op.device, user: op.user, seq: op.seq });
    if (layerOf(op.path) === 'doc') {
      let h = this.hist.get(op.path);
      if (!h) this.hist.set(op.path, (h = []));
      h.push({ seq: op.seq, value: op.value, device: op.device });
    }
  }

  private append(partial: Omit<ServerOp, 'seq' | 'at'>): ServerOp {
    const op: ServerOp = { ...partial, seq: this.seq + 1, at: Date.now() };
    this.index(op);
    fs.appendFileSync(this.file, JSON.stringify(op) + '\n');
    return op;
  }

  private sys(p: string, value: unknown): ServerOp {
    const hlc = this.clock.now();
    return this.append({ id: hlc, device: 'server', user: 'system', hlc, path: p, value, seenSeq: this.seq, applied: true });
  }

  private seed(): void {
    if (this.seedKind === 'live') return this.seedLive();
    this.sys('doc/title', 'Q4 Growth Dashboard');
    this.sys('acl/ava', 'owner');
    this.sys('acl/sam', 'editor');
    const widgets: [string, string, string, string, string, number][] = [
      ['rev', 'Revenue', 'kpi', 'revenue', 'indigo', 1],
      ['ord', 'Orders', 'kpi', 'orders', 'teal', 1],
      ['churn', 'Churn rate', 'kpi', 'churn', 'rose', 1],
      ['lat', 'p95 latency', 'kpi', 'latency', 'amber', 1],
      ['users', 'Active users', 'line', 'users', 'sky', 2],
      ['fail', 'Failed payments', 'bar', 'failed', 'rose', 2],
      ['regions', 'Revenue by region', 'table', 'revenue', 'violet', 4],
    ];
    widgets.forEach(([id, title, kind, metric, color, span], i) => {
      this.sys(`w/${id}/exists`, true);
      this.sys(`w/${id}/title`, title);
      this.sys(`w/${id}/kind`, kind);
      this.sys(`w/${id}/metric`, metric);
      this.sys(`w/${id}/color`, color);
      this.sys(`w/${id}/span`, span);
      this.sys(`w/${id}/order`, (i + 1) * 10);
    });
  }

  /** Default workspace: a dashboard wired to real, public, keyless data sources. */
  private seedLive(): void {
    this.sys('doc/title', 'Market & Product Pulse');
    this.sys('acl/ava', 'owner');
    this.sys('acl/sam', 'editor');
    const sources: [string, SourceConfig['kind'], string, Record<string, string>, SourceConfig['interval']][] = [
      ['btc', 'crypto', 'Bitcoin price', { coin: 'bitcoin', days: '90' }, '1h'],
      ['eth', 'crypto', 'Ethereum price', { coin: 'ethereum', days: '90' }, '1h'],
      ['usdinr', 'fx', 'USD → INR', { base: 'USD', quote: 'INR', days: '90' }, '6h'],
      ['mumbai', 'weather', 'Mumbai max temp', { city: 'Mumbai', days: '30' }, '1h'],
      ['react', 'npm', 'React downloads / day', { pkg: 'react', days: '90' }, '1d'],
      ['aiwiki', 'wiki', '“Artificial intelligence” views', { article: 'Artificial_intelligence', days: '30' }, '1d'],
    ];
    for (const [id, kind, label, params, interval] of sources)
      this.sys(`doc/sources/${id}`, {
        id,
        kind,
        label,
        params,
        interval,
        at: Date.now(),
        createdBy: 'Template',
      } satisfies SourceConfig);
    this.sys('doc/source', { type: 'live', label: 'Public data sources' });
    const widgets: [string, string, string, string, string, number][] = [
      ['btc', 'Bitcoin', 'kpi', 'btc', 'indigo', 1],
      ['eth', 'Ethereum', 'kpi', 'eth', 'teal', 1],
      ['fx', 'USD → INR', 'kpi', 'usdinr', 'violet', 1],
      ['wx', 'Mumbai max temp', 'kpi', 'mumbai', 'sky', 1],
      ['npm', 'React downloads / day', 'line', 'react', 'amber', 2],
      ['wiki', 'Wikipedia: AI page views', 'bar', 'aiwiki', 'rose', 2],
      ['btc90', 'Bitcoin · 90 days', 'line', 'btc', 'indigo', 4],
    ];
    widgets.forEach(([id, title, kind, source, color, span], i) => {
      this.sys(`w/${id}/exists`, true);
      this.sys(`w/${id}/title`, title);
      this.sys(`w/${id}/kind`, kind);
      this.sys(`w/${id}/source`, source);
      this.sys(`w/${id}/metric`, 'revenue');
      this.sys(`w/${id}/color`, color);
      this.sys(`w/${id}/span`, span);
      this.sys(`w/${id}/order`, (i + 1) * 10);
    });
  }

  // ---------------------------------------------------------------- real data
  /** Start fetching real data for this workspace (not used by unit tests). */
  startPolling(): void {
    if (this.live) return;
    this.live = true;
    void this.poll();
    const t = setInterval(() => void this.poll(), 30_000);
    t.unref();
    G.__continuumTimers?.push(t);
  }

  private sources(): SourceConfig[] {
    const out: SourceConfig[] = [];
    for (const [k, r] of this.state) {
      if (!k.startsWith('doc/sources/') || !r.value) continue;
      const c = r.value as SourceConfig;
      if (c.kind !== 'csv') out.push(c);
    }
    return out;
  }

  private async poll(): Promise<void> {
    const now = Date.now();
    for (const c of this.sources()) {
      const data = this.state.get(`data/${c.id}`)?.value as SourceData | undefined;
      const due = !data || now - data.fetchedAt >= (INTERVAL_MS[c.interval] ?? INTERVAL_MS['1h']);
      if (due && now - (this.lastTry.get(c.id) ?? 0) > 60_000) await this.refresh(c.id);
    }
  }

  /** Fetch one source now and write the result into the log. */
  async refresh(id: string): Promise<SourceData | null> {
    const cfg = this.state.get(`doc/sources/${id}`)?.value as SourceConfig | undefined;
    if (!cfg || cfg.kind === 'csv' || this.fetching.has(id)) return null;
    const prev = this.state.get(`data/${id}`)?.value as SourceData | undefined;
    // Manual refreshes are cheap to spam; don't let them hammer the upstream API or grow the log.
    if (prev && Date.now() - (this.lastTry.get(id) ?? 0) < REFRESH_COOLDOWN_MS) return prev;
    this.fetching.add(id);
    this.lastTry.set(id, Date.now());
    let next: SourceData;
    try {
      next = await fetchSource(cfg);
      if (prev && !prev.error && deepEqual(prev.points, next.points)) {
        this.fetching.delete(id);
        return prev; // nothing new: don't grow the log
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (prev?.error === msg) {
        this.fetching.delete(id);
        return prev; // same failure as last time: nothing new to record
      }
      next = prev
        ? { ...prev, error: msg, errorAt: Date.now() }
        : { points: [], unit: 'number', label: cfg.label, origin: cfg.kind, fetchedAt: 0, error: msg, errorAt: Date.now() };
    }
    this.fetching.delete(id);
    // the source may have been removed while we were fetching
    if (!this.state.get(`doc/sources/${id}`)?.value) return null;
    const op = this.sys(`data/${id}`, next);
    broadcast(this, { t: 'ops', ops: [op] });
    return next;
  }

  role(user: string): Role {
    return (this.state.get(`acl/${user}`)?.value as Role | undefined) ?? 'editor';
  }

  /** Permissions are part of state too, and are enforced on replay of offline queues. */
  private check(op: ClientOp): string | null {
    const role = this.role(op.user);
    const [head, owner] = op.path.split('/');
    switch (layerOf(op.path)) {
      case 'doc':
        return role === 'viewer' ? `${op.user} has view-only access` : null;
      case 'user':
        return owner === op.user ? null : 'Cannot write another person’s drafts';
      case 'session':
        return owner === op.device ? null : 'Cannot write another device’s session';
      case 'system':
        if (head === 'acl') return role === 'owner' ? null : 'Only the owner can change access';
        if (head === 'conf') {
          if (role === 'viewer') return `${op.user} has view-only access`;
          const v = op.value as Partial<Conflict> | null;
          if (!isConflict(this.state.get(op.path)?.value)) return 'Conflicts are created by the server';
          if (!v || typeof v !== 'object' || v.status !== 'resolved') return 'A conflict can only be marked resolved';
          return null;
        }
        if (head === 'data') return 'Source data is written by the server';
        if (head === 'revoked') {
          // You can sign out your own devices; the owner can sign out anyone's.
          const target = op.path.split('/')[1];
          const targetUser = this.state.get(`sess/${target}/user`)?.value;
          return role === 'owner' || targetUser === op.user ? null : 'You can only sign out your own devices';
        }
        return 'Unknown namespace';
    }
  }

  private nameOf(device: string): string {
    if (device === 'server') return 'Server';
    const n = this.state.get(`sess/${device}/name`)?.value;
    if (typeof n === 'string') return n;
    for (const c of this.clients) if (c.info?.device === device) return c.info.name;
    return device;
  }

  private partyReg(r: Reg): Party {
    return { value: r.value, device: r.device, user: r.user, name: this.nameOf(r.device), hlc: r.hlc };
  }

  private partyOp(op: ClientOp, value = op.value): Party {
    return { value, device: op.device, user: op.user, name: this.nameOf(op.device), hlc: op.hlc };
  }

  /** The value the author was editing from: what they had seen, plus their own earlier edits. */
  private baseFor(op: ClientOp): unknown {
    let base: unknown = undefined;
    for (const e of this.hist.get(op.path) ?? []) {
      if (e.seq <= op.seenSeq || e.device === op.device) base = e.value;
      else break;
    }
    return base;
  }

  /** The server's own conflict record, marked resolved with the client's (length-capped) note. */
  private resolution(op: ClientOp): Conflict {
    const cur = this.state.get(op.path)!.value as Conflict;
    const note = (op.value as { resolution?: unknown }).resolution;
    return { ...cur, status: 'resolved', resolution: typeof note === 'string' ? note.slice(0, 200) : 'Resolved' };
  }

  private openConflictFor(p: string, structural: boolean): Conflict | undefined {
    for (const [k, r] of this.state) {
      if (!k.startsWith('conf/')) continue;
      const c = r.value;
      if (!isConflict(c)) continue;
      if (c.status !== 'open' || c.path !== p) continue;
      const isStructural = c.kind === 'edit-deleted' || c.kind === 'deleted-edited';
      if (isStructural === structural) return c;
    }
    return undefined;
  }

  private conflict(c: Omit<Conflict, 'id' | 'at'>): ServerOp {
    const structural = c.kind === 'edit-deleted' || c.kind === 'deleted-edited';
    const existing = c.status === 'open' ? this.openConflictFor(c.path, structural) : undefined;
    const id = existing?.id ?? `c${this.seq + 1}`;
    return this.sys(`conf/${id}`, { ...c, id, at: Date.now() } satisfies Conflict);
  }

  isRevoked(device: string): boolean {
    return !!this.state.get(`revoked/${device}`)?.value;
  }

  /**
   * Apply one client op. Never leaves the log half-applied: if anything throws after an op was
   * appended, the ops already written are still returned so every replica receives them.
   */
  submit(op: ClientOp): SubmitResult {
    const before = this.seq;
    try {
      return this.apply(op);
    } catch (err) {
      console.error(`[${this.id}] failed to apply op on ${op.path}:`, err);
      const out = this.ops.filter((o) => o.seq > before);
      return out.length ? { out } : { out, reject: 'Server error while applying this change' };
    }
  }

  private apply(op: ClientOp): SubmitResult {
    if (this.ids.has(op.id)) return { out: [] }; // idempotent replay of a resent outbox
    if (this.isRevoked(op.device)) return { out: [], reject: 'This device was signed out remotely' };
    const reason = this.check(op);
    if (reason) return { out: [], reject: reason };
    // A clock far in the future would win every conflict and poison every replica's clock.
    // Keep the edit, but re-stamp it with server time.
    if (isFromFuture(op.hlc)) op = { ...op, hlc: this.clock.now() };
    // Clients may only resolve a conflict record; its contents always come from the server's copy.
    if (op.path.startsWith('conf/')) op = { ...op, value: this.resolution(op) };
    this.clock.recv(op.hlc);

    const out: ServerOp[] = [];
    const cur = this.state.get(op.path);
    const draftOwner = DRAFT.exec(op.path)?.[1];
    const concurrent =
      (layerOf(op.path) === 'doc' || draftOwner !== undefined) &&
      cur !== undefined &&
      cur.seq > op.seenSeq &&
      cur.device !== op.device &&
      !deepEqual(cur.value, op.value);

    if (!concurrent || !cur) {
      out.push(this.append({ ...op, applied: true }));
    } else if (draftOwner !== undefined) {
      // The same person's unsaved work, edited on two devices. The newest edit (by HLC, not by
      // arrival order) wins, so a stale offline device can't clobber newer work; the other value
      // is kept in that person's rescued drafts.
      const incomingWins = op.hlc > cur.hlc;
      out.push(this.append({ ...op, applied: incomingWins }));
      const loser = incomingWins ? { value: cur.value, device: cur.device } : { value: op.value, device: op.device };
      if (loser.value !== null && loser.value !== undefined) {
        out.push(
          this.sys(`user/${draftOwner}/rescued/d${this.seq + 1}`, {
            path: op.path,
            value: loser.value,
            reason: `Older draft from ${this.nameOf(loser.device)}; a newer one from ${this.nameOf(incomingWins ? op.device : cur.device)} was kept`,
            kind: 'older-draft',
            at: Date.now(),
          }),
        );
      }
    } else {
      const base = this.baseFor(op);
      const merged =
        typeof base === 'string' && typeof cur.value === 'string' && typeof op.value === 'string'
          ? merge3(base, cur.value, op.value)
          : null;
      if (merged !== null) {
        out.push(this.append({ ...op, value: merged, orig: op.value, applied: true, rhlc: this.clock.now() }));
        out.push(
          this.conflict({
            kind: 'merged',
            path: op.path,
            base,
            winner: this.partyReg(cur),
            loser: this.partyOp(op),
            result: merged,
            status: 'auto',
          }),
        );
      } else {
        // Deterministic last-writer-wins by HLC, but the losing value is kept
        // in a conflict record so nothing is silently thrown away.
        const incomingWins = op.hlc > cur.hlc;
        const curP = this.partyReg(cur);
        const opP = this.partyOp(op);
        out.push(this.append({ ...op, applied: incomingWins }));
        out.push(
          this.conflict({
            kind: 'value',
            path: op.path,
            base,
            winner: incomingWins ? opP : curP,
            loser: incomingWins ? curP : opP,
            status: 'open',
          }),
        );
      }
    }

    // Structural conflicts: editing a widget someone else deleted (and vice versa).
    const m = /^w\/([^/]+)\/([^/]+)$/.exec(op.path);
    if (m) {
      const [, wid, field] = m;
      const existsPath = `w/${wid}/exists`;
      if (field !== 'exists') {
        const ex = this.state.get(existsPath);
        if (ex && ex.value === false && ex.seq > op.seenSeq && ex.device !== op.device) {
          out.push(
            this.conflict({
              kind: 'edit-deleted',
              path: existsPath,
              widget: wid,
              field,
              winner: this.partyReg(ex),
              loser: this.partyOp(op),
              status: 'open',
            }),
          );
        }
      } else if (op.value === false) {
        for (const [p, r] of this.state) {
          if (!p.startsWith(`w/${wid}/`) || p === existsPath) continue;
          if (r.seq > op.seenSeq && r.device !== op.device) {
            out.push(
              this.conflict({
                kind: 'deleted-edited',
                path: existsPath,
                widget: wid,
                field: p.split('/')[2],
                winner: this.partyOp(op),
                loser: this.partyReg(r),
                status: 'open',
              }),
            );
            break;
          }
        }
      }
    }
    // A newly connected (or edited) live source is fetched straight away.
    if (this.live && op.path.startsWith('doc/sources/') && op.value && (op.value as SourceConfig).kind !== 'csv') {
      const id = op.path.split('/')[2];
      setImmediate(() => void this.refresh(id));
    }
    return { out };
  }

  presence(): Presence[] {
    return [...this.clients].flatMap((c) => (c.info ? [c.info] : []));
  }
}

const workspaces = new Map<string, Workspace>();

export function getWorkspace(id: string): Workspace {
  const safe = /^[a-zA-Z0-9_-]{1,40}$/.test(id) ? id : 'demo';
  let w = workspaces.get(safe);
  if (!w) {
    w = new Workspace(safe);
    workspaces.set(safe, w);
    if (process.env.CONTINUUM_NO_FETCH !== '1') w.startPolling();
  }
  return w;
}

function send(sock: WebSocket, msg: ServerMsg): void {
  if (sock.readyState === sock.OPEN) sock.send(JSON.stringify(msg));
}

function broadcast(w: Workspace, msg: ServerMsg): void {
  const data = JSON.stringify(msg);
  for (const c of w.clients) if (c.info && c.sock.readyState === c.sock.OPEN) c.sock.send(data);
}

/** Server settings the production entry point can tighten. */
export const serverConfig = {
  /** POST /api/reset wipes a workspace: on in development, opt-in in production. */
  allowReset: true,
};

export function attachSync(server: Server): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.maxPayload });

  server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/sync')) return; // leave Vite HMR alone
    if (!isAllowedOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (sock) => {
      const client: Client = { sock };
      let w: Workspace | null = null;
      const allow = rateLimiter();

      sock.on('message', (raw) => {
        if (!allow()) {
          sock.close(1008, 'rate limit');
          return;
        }
        const msg = parseClientMsg(String(raw));
        if (!msg) return; // malformed frames are dropped, never trusted
        try {
          handle(msg);
        } catch (err) {
          // A bug handling one message must never take the whole server down.
          console.error('[sync] failed to handle message:', err);
        }
      });

      const handle = (msg: NonNullable<ReturnType<typeof parseClientMsg>>) => {
        if (msg.t === 'hello') {
          w = getWorkspace(msg.ws);
          client.info = { device: msg.device, user: msg.user, name: msg.name, kind: msg.kind, since: Date.now() };
          if (w.isRevoked(msg.device)) {
            const by = w.state.get(`revoked/${msg.device}`)?.value as { by?: string } | undefined;
            send(sock, { t: 'revoked', by: by?.by ?? 'another device' });
            sock.close(4001, 'revoked');
            return;
          }
          w.clients.add(client);
          const reset = msg.lastSeq > w.seq;
          send(sock, { t: 'welcome', seq: w.seq, reset });
          if (reset || msg.lastSeq === 0) {
            // Fresh device: one compact snapshot instead of replaying every op ever made.
            send(sock, { t: 'snapshot', seq: w.seq, entries: [...w.state], logOps: w.seq });
          } else {
            for (let i = msg.lastSeq; i < w.ops.length; i += 500) send(sock, { t: 'ops', ops: w.ops.slice(i, i + 500) });
          }
          send(sock, { t: 'caughtUp', seq: w.seq });
          broadcast(w, { t: 'presence', devices: w.presence() });
          return;
        }
        if (msg.t === 'ops' && w && client.info) {
          // Tell the client about ops we refused, so they leave its outbox instead of being resent forever.
          for (const bad of msg.invalid) send(sock, { t: 'reject', op: bad, reason: 'Invalid operation' });
          const out: ServerOp[] = [];
          for (const op of msg.ops) {
            if (op.device !== client.info.device || op.user !== client.info.user) {
              send(sock, { t: 'reject', op, reason: 'Identity mismatch' });
              continue;
            }
            const r = w.submit(op);
            if (r.reject) send(sock, { t: 'reject', op, reason: r.reject });
            out.push(...r.out);
          }
          if (out.length) broadcast(w, { t: 'ops', ops: out });
          // Remote sign-out takes effect immediately on a connected device.
          for (const o of out) {
            if (!o.path.startsWith('revoked/') || !o.value) continue;
            const target = o.path.split('/')[1];
            for (const c of w.clients) {
              if (c.info?.device !== target) continue;
              send(c.sock, { t: 'revoked', by: (o.value as { by?: string }).by ?? 'another device' });
              c.sock.close(4001, 'revoked');
            }
          }
        }
      };

      sock.on('error', (err) => console.warn('[sync] socket error:', err.message));
      sock.on('close', () => {
        if (!w) return;
        w.clients.delete(client);
        broadcast(w, { t: 'presence', devices: w.presence() });
      });
    });
  });
}

function json(res: ServerResponse, code: number, body: unknown): void {
  res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify(body));
}

/** REST endpoints. Returns false when the request is not an API call. */
export function handleApi(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url ?? '/', 'http://local');
  if (!url.pathname.startsWith('/api/')) return false;
  const w = getWorkspace(url.searchParams.get('ws') ?? 'demo');
  if (url.pathname === '/api/log' && req.method === 'GET') json(res, 200, w.ops);
  else if (url.pathname === '/api/health') json(res, 200, { ok: true, seq: w.seq, devices: w.presence().length });
  else if (url.pathname === '/api/reset' && req.method === 'POST') {
    if (serverConfig.allowReset) {
      w.reset();
      json(res, 200, { ok: true, seq: w.seq });
    } else {
      json(res, 403, { error: 'Reset is disabled on this server' });
    }
  } else if (url.pathname === '/api/refresh' && req.method === 'POST') {
    void w.refresh(url.searchParams.get('id') ?? '').then((d) => json(res, d ? 200 : 404, d ?? { error: 'unknown source' }));
  } else if (url.pathname === '/api/preview' && req.method === 'POST') {
    // Live preview for the connect wizard: fetch without saving anything.
    let body = '';
    req.on('data', (c: Buffer) => {
      body += c;
      if (body.length > 20_000) req.destroy();
    });
    req.on('end', () => {
      let cfg: Pick<SourceConfig, 'kind' | 'params'>;
      try {
        cfg = JSON.parse(body);
      } catch {
        return json(res, 400, { error: 'Bad request' });
      }
      if (!cfg || typeof cfg.kind !== 'string' || (cfg.params != null && typeof cfg.params !== 'object')) {
        return json(res, 400, { error: 'Bad request' });
      }
      previewSource(cfg).then(
        (d) => json(res, 200, d),
        (err: unknown) => json(res, 422, { error: err instanceof Error ? err.message : String(err) }),
      );
    });
  } else json(res, 404, { error: 'not found' });
  return true;
}
