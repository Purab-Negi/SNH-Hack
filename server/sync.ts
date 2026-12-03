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
import { INTERVAL_MS, fetchCached, previewSource } from './sources.ts';
import { LIMITS, isAllowedOrigin, parseClientMsg, rateLimiter } from './validate.ts';
import { AuthStore, clientIp, readJsonBody, sendJson, sessionCookie, sessionId, type SignedIn } from './auth.ts';
import {
  LINK_ACL,
  accessOf,
  deepEqual,
  layerOf,
  type Access,
  type DeniedReason,
  merge3,
  type ClientOp,
  type Conflict,
  type Party,
  type Presence,
  type Reg,
  type ServerMsg,
  type SourceConfig,
  type SourceData,
  type ServerOp,
} from '../shared/protocol.ts';

/** Unsaved per-person drafts: user/<user>/draft/<widget>/<field>. */
const DRAFT = /^user\/([^/]+)\/draft\//;

const REFRESH_COOLDOWN_MS = 10_000;

/** Compact the log once this many ops have been appended since the last compaction. */
export const COMPACT_EVERY = 2000;
/** The most recent ops are never compacted (outbox replays are de-duplicated by op id). */
const KEEP_RECENT = 500;
/** Unload a workspace from memory after this long with nobody connected. */
const IDLE_UNLOAD_MS = 10 * 60_000;

const isConflict = (v: unknown): v is Conflict =>
  !!v && typeof v === 'object' && typeof (v as Conflict).id === 'string' && typeof (v as Conflict).path === 'string';

const DATA_DIR = process.env.CONTINUUM_DATA ?? path.resolve(process.cwd(), 'data');

let defaultAuth: AuthStore | null = null;
/** The account store for this server (accounts are global, not per workspace). */
export function getAuth(): AuthStore {
  return (defaultAuth ??= new AuthStore(path.join(DATA_DIR, 'accounts')));
}

/**
 * Read-side privacy: a person's unsaved work (user/<name>/…) is only ever sent to that person.
 * Everything else is shared with every member of the workspace.
 */
export function visibleTo(p: string, user: string): boolean {
  return !p.startsWith('user/') || p.startsWith(`user/${user}/`);
}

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
  private _seq = 0;
  /** Log lines waiting to be written: one write per event-loop turn, not one per op. */
  private buffer: string[] = [];
  private compactedAt = 0;
  private compactQueued = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Last time anyone used this workspace (for unloading idle ones). */
  lastActive = Date.now();
  /** Ops waiting to be broadcast at the end of this event-loop turn. */
  outbound: ServerOp[] = [];

  constructor(id: string, dir = DATA_DIR, seed: 'live' | 'sample' = 'live') {
    this.id = id;
    this.seedKind = seed;
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, `${id}.jsonl`);
    this.load();
  }

  /** The last sequence number assigned. Compaction leaves gaps, so this isn't ops.length. */
  get seq(): number {
    return this._seq;
  }

  private load(): void {
    this.ops = [];
    this.state.clear();
    this.hist.clear();
    this.ids.clear();
    this._seq = 0;
    this.compactedAt = 0;
    if (fs.existsSync(this.file)) {
      for (const line of fs.readFileSync(this.file, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const op = JSON.parse(line) as ServerOp;
          if (op.seq > this._seq && !this.ids.has(op.id)) this.index(op);
        } catch {
          /* skip a torn final line after a crash */
        }
      }
    }
    if (this.ops.length === 0) this.seed();
    else if (this.ops.length > 2 * COMPACT_EVERY) this.compact();
  }

  /** Ops a device missed: everything after the last sequence number it saw. */
  opsAfter(seq: number): ServerOp[] {
    let lo = 0;
    let hi = this.ops.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.ops[mid].seq <= seq) lo = mid + 1;
      else hi = mid;
    }
    return this.ops.slice(lo);
  }

  /** Write any buffered log lines now (also called on shutdown and before unloading). */
  flushSync(): void {
    if (!this.buffer.length) return;
    const data = this.buffer.join('');
    this.buffer = [];
    fs.appendFileSync(this.file, data);
  }

  /**
   * Log compaction. Document history (doc/, w/) is kept in full, so time travel and merge bases
   * still work. Everything else (UI sessions, drafts, presence timestamps, data refreshes,
   * conflict records, permissions) keeps only its latest value per path, which is all any
   * replica needs to reach the same state. The newest ops are left untouched.
   */
  compact(): { before: number; after: number } {
    this.flushSync();
    const before = this.ops.length;
    const cutoff = this._seq - KEEP_RECENT;
    const latest = new Map<string, number>();
    this.ops.forEach((o, i) => o.applied && latest.set(o.path, i));
    const kept = this.ops.filter((o, i) => o.seq > cutoff || layerOf(o.path) === 'doc' || latest.get(o.path) === i);
    const tmp = `${this.file}.compact.tmp`;
    fs.writeFileSync(tmp, kept.map((o) => JSON.stringify(o) + '\n').join(''));
    fs.renameSync(tmp, this.file); // atomic: a crash leaves either the old log or the new one
    this.ops = kept;
    this.ids = new Set(kept.map((o) => o.id));
    this.compactedAt = this._seq;
    return { before, after: kept.length };
  }

  /** Stop background work and write everything to disk (before unloading or exiting). */
  close(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.live = false;
    this.flushSync();
  }

  reset(): void {
    this.buffer = [];
    if (fs.existsSync(this.file)) fs.rmSync(this.file);
    this.load();
    this.lastTry.clear();
    if (this.live) setImmediate(() => void this.poll());
    for (const c of this.clients) c.sock.close(4000, 'reset');
  }

  private index(op: ServerOp): void {
    this.ops.push(op);
    this.ids.add(op.id);
    if (op.seq > this._seq) this._seq = op.seq;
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
    const op: ServerOp = { ...partial, seq: this._seq + 1, at: Date.now() };
    this.index(op);
    // Group commit: every op appended in this turn of the event loop goes to disk in one write.
    if (this.buffer.push(JSON.stringify(op) + '\n') === 1) setImmediate(() => this.flushSync());
    if (!this.compactQueued && this._seq - this.compactedAt >= COMPACT_EVERY) {
      this.compactQueued = true; // after the current submit finishes, not in the middle of it
      setImmediate(() => {
        this.compactQueued = false;
        this.compact();
      });
    }
    return op;
  }

  private sys(p: string, value: unknown): ServerOp {
    const hlc = this.clock.now();
    return this.append({ id: hlc, device: 'server', user: 'system', hlc, path: p, value, seenSeq: this.seq, applied: true });
  }

  private seed(): void {
    if (this.seedKind === 'live') return this.seedLive();
    this.sys('doc/title', 'Q4 Growth Dashboard');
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
    this.timer = t;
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
      next = await fetchCached(cfg);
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

  role(user: string): Access {
    return accessOf((p) => this.state.get(p)?.value, user);
  }

  /**
   * A signed-in person opens this workspace. If it has no owner with a real account yet (new, or
   * created before accounts existed), they claim it: they become owner and leftover demo
   * identities are removed from the access list. Returns their access and any ops written.
   */
  admit(user: string, isAccount: (u: string) => boolean): { access: Access; out: ServerOp[] } {
    const out: ServerOp[] = [];
    const acl = [...this.state].filter(([k, r]) => k.startsWith('acl/') && k !== LINK_ACL && r.value);
    const hasOwner = acl.some(([k, r]) => r.value === 'owner' && isAccount(k.slice(4)));
    if (!hasOwner) {
      for (const [k] of acl) if (!isAccount(k.slice(4))) out.push(this.sys(k, null));
      out.push(this.sys(`acl/${user}`, 'owner'));
    }
    return { access: this.role(user), out };
  }

  /** Permissions are part of state too, and are enforced on replay of offline queues. */
  private check(op: ClientOp): string | null {
    const role = this.role(op.user);
    if (role === 'none') return 'No access to this workspace';
    const [head, owner] = op.path.split('/');
    switch (layerOf(op.path)) {
      case 'doc':
        return role === 'viewer' ? `${op.user} has view-only access` : null;
      case 'user':
        return owner === op.user ? null : 'Cannot write another person’s drafts';
      case 'session':
        return owner === op.device ? null : 'Cannot write another device’s session';
      case 'system':
        if (head === 'acl') {
          if (role !== 'owner') return 'Only the owner can change access';
          if (op.path === LINK_ACL)
            return ['editor', 'viewer', 'none'].includes(op.value as string) ? null : 'Invalid link access';
          if (op.value !== null && !['owner', 'editor', 'viewer'].includes(op.value as string)) return 'Invalid role';
          if (owner === op.user && op.value !== 'owner') return 'You can’t remove your own ownership';
          return null;
        }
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
  w.lastActive = Date.now();
  return w;
}

/** Unload workspaces nobody has used for a while: memory and polling scale with active use, not history. */
export function unloadIdle(now = Date.now(), idleMs = IDLE_UNLOAD_MS): string[] {
  const out: string[] = [];
  for (const [id, w] of workspaces) {
    if (w.clients.size > 0 || now - w.lastActive < idleMs) continue;
    w.close();
    workspaces.delete(id);
    out.push(id);
  }
  return out;
}
{
  const sweep = setInterval(() => unloadIdle(), 60_000);
  sweep.unref();
  G.__continuumTimers?.push(sweep);
}

/** Write every loaded workspace's buffered log lines (graceful shutdown). */
export function flushAll(): void {
  for (const w of workspaces.values()) w.flushSync();
}

function send(sock: WebSocket, msg: ServerMsg): void {
  if (sock.readyState === sock.OPEN) sock.send(JSON.stringify(msg));
}

function broadcast(w: Workspace, msg: ServerMsg): void {
  if (msg.t === 'ops') {
    // Coalesce: everything sequenced in this turn of the event loop goes out as one frame per client.
    if (w.outbound.push(...msg.ops) === msg.ops.length) setImmediate(() => flushBroadcast(w));
    return;
  }
  const data = JSON.stringify(msg);
  for (const c of w.clients) if (c.info && c.sock.readyState === c.sock.OPEN) c.sock.send(data);
}

function flushBroadcast(w: Workspace): void {
  const ops = w.outbound;
  w.outbound = [];
  if (!ops.length) return;
  // Serialise once per audience: once for everyone, or once per person when private drafts are involved.
  const hasPrivate = ops.some((o) => o.path.startsWith('user/'));
  const frames = new Map<string, string | null>();
  for (const c of w.clients) {
    if (!c.info || c.sock.readyState !== c.sock.OPEN) continue;
    const user = c.info.user;
    const key = hasPrivate ? user : '*';
    let frame = frames.get(key);
    if (frame === undefined) {
      const visible = hasPrivate ? ops.filter((o) => visibleTo(o.path, user)) : ops;
      frame = visible.length ? JSON.stringify({ t: 'ops', ops: visible } satisfies ServerMsg) : null;
      frames.set(key, frame);
    }
    if (frame) c.sock.send(frame);
  }
}

function deny(sock: WebSocket, reason: DeniedReason, message: string): void {
  send(sock, { t: 'denied', reason, message });
  sock.close(reason === 'signed-out' || reason === 'account-changed' ? 4401 : 4403, reason);
}

/** Server settings the production entry point can tighten. */
export const serverConfig = {
  /** POST /api/reset wipes a workspace: on in development, opt-in in production. */
  allowReset: true,
};

export function attachSync(server: Server, opts: { auth?: AuthStore } = {}): void {
  const wss = new WebSocketServer({ noServer: true, maxPayload: LIMITS.maxPayload });
  const auth = opts.auth ?? getAuth();

  server.on('upgrade', (req, socket, head) => {
    if (!req.url?.startsWith('/sync')) return; // leave Vite HMR alone
    if (!isAllowedOrigin(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    const sid = sessionId(req);
    wss.handleUpgrade(req, socket, head, (sock) => {
      const client: Client = { sock };
      // Identity comes from the session cookie, never from what the client says about itself.
      const who: SignedIn | null = auth.session(sid);
      if (!who) return deny(sock, 'signed-out', 'Sign in to sync this workspace.');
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
        // A session can end while a socket is open (signed out elsewhere, or remotely).
        if (!auth.session(who.sid)) return deny(sock, 'signed-out', 'You were signed out. Sign in again to sync.');
        if (msg.t === 'hello') {
          if (msg.user !== who.user)
            return deny(sock, 'account-changed', `This device is signed in as ${who.user}. Reload to continue as them.`);
          const target = getWorkspace(msg.ws);
          const deviceUser = target.state.get(`sess/${msg.device}/user`)?.value;
          if (deviceUser && deviceUser !== who.user)
            return deny(sock, 'device-taken', 'This device id belongs to another account.');
          const admitted = target.admit(who.user, (u) => auth.exists(u));
          if (admitted.out.length) {
            broadcast(target, { t: 'ops', ops: admitted.out });
            flushBroadcast(target); // now, before this device joins: its snapshot already includes these
          }
          if (admitted.access === 'none')
            return deny(sock, 'no-access', 'You don’t have access to this workspace. Ask its owner to add you.');
          w = target;
          auth.bindDevice(who.sid, msg.device);
          client.info = { device: msg.device, user: who.user, name: msg.name, kind: msg.kind, since: Date.now() };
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
            const entries = [...w.state].filter(([p]) => visibleTo(p, who.user));
            send(sock, { t: 'snapshot', seq: w.seq, entries, logOps: w.seq });
          } else {
            const missed = w.opsAfter(msg.lastSeq).filter((o) => visibleTo(o.path, who.user));
            for (let i = 0; i < missed.length; i += 500) send(sock, { t: 'ops', ops: missed.slice(i, i + 500) });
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
            auth.revokeDevice(target); // its sign-in stops working too, not just this workspace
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
        w.lastActive = Date.now();
        broadcast(w, { t: 'presence', devices: w.presence() });
      });
    });
  });
}

const json = sendJson;

/** A workspace that already exists (loaded, or on disk). Never creates one. */
function existingWorkspace(id: string): Workspace | null {
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id)) return null;
  if (workspaces.has(id) || fs.existsSync(path.join(DATA_DIR, `${id}.jsonl`))) return getWorkspace(id);
  return null;
}

/** Sign-up, sign-in, sign-out and "who am I". */
async function handleAuth(route: string, req: IncomingMessage, res: ServerResponse, auth: AuthStore): Promise<void> {
  if (route === '/api/auth/me' && req.method === 'GET') {
    const who = auth.session(sessionId(req));
    return who ? json(res, 200, { user: who.user, name: who.name }) : json(res, 401, { error: 'Not signed in' });
  }
  if (route === '/api/auth/logout' && req.method === 'POST') {
    auth.logout(sessionId(req));
    return json(res, 200, { ok: true }, { 'set-cookie': sessionCookie(req, null) });
  }
  if ((route === '/api/auth/login' || route === '/api/auth/signup') && req.method === 'POST') {
    const body = await readJsonBody(req);
    if (!body) return json(res, 400, { error: 'Bad request' });
    const r =
      route === '/api/auth/signup'
        ? await auth.signup(body.username, body.name, body.password, clientIp(req))
        : await auth.login(body.username, body.password, clientIp(req));
    if (!r.ok) return json(res, r.status, { error: r.error });
    return json(
      res,
      route === '/api/auth/signup' ? 201 : 200,
      { user: r.account.id, name: r.account.name },
      { 'set-cookie': sessionCookie(req, r.sid) },
    );
  }
  json(res, 404, { error: 'not found' });
}

/** REST endpoints. Returns false when the request is not an API call. */
export function handleApi(req: IncomingMessage, res: ServerResponse, auth: AuthStore = getAuth()): boolean {
  const url = new URL(req.url ?? '/', 'http://local');
  if (!url.pathname.startsWith('/api/')) return false;
  // Cookies ride along on cross-site requests; refuse state changes that a browser didn't send from this site.
  if (req.method !== 'GET' && req.method !== 'HEAD' && !isAllowedOrigin(req)) {
    json(res, 403, { error: 'Cross-site request refused' });
    return true;
  }
  if (url.pathname.startsWith('/api/auth/')) {
    handleAuth(url.pathname, req, res, auth).catch((err: unknown) => {
      console.error('[auth]', err);
      if (!res.headersSent) json(res, 500, { error: 'Server error' });
    });
    return true;
  }
  const wsId = url.searchParams.get('ws') ?? 'demo';
  if (url.pathname === '/api/health') {
    const w = workspaces.get(wsId); // health checks never create workspaces
    json(res, 200, { ok: true, seq: w?.seq ?? 0, devices: w?.presence().length ?? 0 });
    return true;
  }

  const who = auth.session(sessionId(req));
  if (!who) {
    json(res, 401, { error: 'Sign in first' });
    return true;
  }

  if (url.pathname === '/api/preview' && req.method === 'POST') {
    // Live preview for the connect wizard: fetch without saving anything.
    void readJsonBody(req, 20_000).then((cfg) => {
      if (!cfg || typeof cfg.kind !== 'string' || (cfg.params != null && typeof cfg.params !== 'object')) {
        return json(res, 400, { error: 'Bad request' });
      }
      previewSource(cfg as Pick<SourceConfig, 'kind' | 'params'>).then(
        (d) => json(res, 200, d),
        (err: unknown) => json(res, 422, { error: err instanceof Error ? err.message : String(err) }),
      );
    });
    return true;
  }

  const w = existingWorkspace(wsId);
  const access = w?.role(who.user) ?? 'none';
  if (!w || access === 'none') {
    json(res, 404, { error: 'No such workspace, or no access' });
    return true;
  }
  if (url.pathname === '/api/log' && req.method === 'GET') {
    json(
      res,
      200,
      w.ops.filter((o) => visibleTo(o.path, who.user)),
    );
  } else if (url.pathname === '/api/reset' && req.method === 'POST') {
    if (!serverConfig.allowReset) json(res, 403, { error: 'Reset is disabled on this server' });
    else if (access !== 'owner') json(res, 403, { error: 'Only the owner can reset a workspace' });
    else {
      w.reset();
      w.admit(who.user, (u) => auth.exists(u)); // the person who reset it keeps it
      json(res, 200, { ok: true, seq: w.seq });
    }
  } else if (url.pathname === '/api/refresh' && req.method === 'POST') {
    if (access === 'viewer') json(res, 403, { error: 'View-only access' });
    else void w.refresh(url.searchParams.get('id') ?? '').then((d) => json(res, d ? 200 : 404, d ?? { error: 'unknown source' }));
  } else json(res, 404, { error: 'not found' });
  return true;
}
