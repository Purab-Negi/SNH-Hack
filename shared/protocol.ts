/**
 * Shared model + wire protocol for Continuum.
 *
 * All application state — document content, unsaved drafts, half-finished
 * actions, and per-device UI state — lives in ONE flat map of paths to
 * last-writer-wins registers. Every change is an operation in an append-only
 * log, so state can be reconstructed on any device at any point in time.
 *
 * Paths are namespaced into layers:
 *   doc/…, w/…      DOC      shared workspace content (conflict-checked)
 *   user/<u>/…      USER     one person's unsaved work: drafts, wizards, calculators
 *   sess/<d>/…      SESSION  one device's UI: stage, selection, focus+caret, scroll anchor
 *   acl/…, conf/…   SYSTEM   permissions and conflict records
 *   revoked/<d>     SYSTEM   remote sign-out of a lost device
 *   doc/sources/<id>  DOC    a connected data source (config)
 *   data/<id>       SYSTEM   the latest series fetched by the server for a source
 */

export type Role = 'owner' | 'editor' | 'viewer';
/** What a signed-in person gets in a workspace: an explicit role, or what "anyone with the link" gets. */
export type Access = Role | 'none';
export type LinkAccess = 'editor' | 'viewer' | 'none';
/** acl/_link: the role for signed-in people without an explicit one (usernames can't start with "_"). */
export const LINK_ACL = 'acl/_link';

export function accessOf(get: (path: string) => unknown, user: string): Access {
  const r = get(`acl/${user}`);
  if (r === 'owner' || r === 'editor' || r === 'viewer') return r;
  const link = get(LINK_ACL);
  return link === 'viewer' || link === 'none' ? link : 'editor';
}
export type Layer = 'doc' | 'user' | 'session' | 'system';

export interface ClientOp {
  /** Globally unique (an HLC, which embeds the device id). */
  id: string;
  device: string;
  user: string;
  hlc: string;
  path: string;
  value: unknown;
  /** Last server sequence the author had seen when making this edit (its causal horizon). */
  seenSeq: number;
}

export interface ServerOp extends ClientOp {
  seq: number;
  at: number;
  /** Whether this op became the register value (false = lost a last-writer-wins race). */
  applied: boolean;
  /** Register clock override (set when the server writes a merged value). */
  rhlc?: string;
  /** The author's original value when the server stored a 3-way merge instead. */
  orig?: unknown;
}

export interface Reg {
  value: unknown;
  hlc: string;
  device: string;
  user: string;
  seq: number;
  pending?: boolean;
}

export interface Presence {
  device: string;
  user: string;
  name: string;
  kind: string;
  since: number;
}

export interface Party {
  value: unknown;
  device: string;
  user: string;
  name: string;
  hlc: string;
}

export type ConflictKind = 'value' | 'merged' | 'edit-deleted' | 'deleted-edited';

export interface Conflict {
  id: string;
  kind: ConflictKind;
  path: string;
  widget?: string;
  field?: string;
  base?: unknown;
  /** The value currently in effect. */
  winner: Party;
  /** The value that was overridden (still recoverable). */
  loser: Party;
  /** For auto merges: the merged result. */
  result?: unknown;
  status: 'open' | 'auto' | 'resolved';
  resolution?: string;
  at: number;
}

export interface DataPoint {
  /** ISO date (YYYY-MM-DD) or a label */
  t: string;
  v: number;
}

export type SourceKind = 'crypto' | 'fx' | 'npm' | 'weather' | 'wiki' | 'rest' | 'csv';
export type Unit = 'usd' | 'rate' | 'count' | 'celsius' | 'number' | 'percent';

export interface SourceConfig {
  id: string;
  kind: SourceKind;
  label: string;
  params: Record<string, string>;
  interval: '15m' | '1h' | '6h' | '1d';
  unit?: Unit;
  /** CSV sources carry their data in the config itself. */
  points?: DataPoint[];
  origin?: string;
  createdBy?: string;
  at: number;
}

export interface SourceData {
  points: DataPoint[];
  unit: Unit;
  label: string;
  origin: string;
  fetchedAt: number;
  /** last refresh failed: previous points are kept */
  error?: string;
  errorAt?: number;
}

export type ClientMsg =
  | { t: 'hello'; ws: string; device: string; user: string; name: string; kind: string; lastSeq: number }
  | { t: 'ops'; ops: ClientOp[] };

export type ServerMsg =
  | { t: 'welcome'; seq: number; reset: boolean }
  | { t: 'ops'; ops: ServerOp[] }
  | { t: 'caughtUp'; seq: number }
  | { t: 'reject'; op: ClientOp; reason: string }
  | { t: 'presence'; devices: Presence[] }
  /** Compact boot for a fresh device: the current state instead of the whole log. */
  | { t: 'snapshot'; seq: number; entries: [string, Reg][]; logOps: number }
  /** This device was signed out from another device. */
  | { t: 'revoked'; by: string }
  /** The connection was refused: not signed in, or no access to this workspace. */
  | { t: 'denied'; reason: DeniedReason; message: string };

export type DeniedReason = 'signed-out' | 'account-changed' | 'no-access' | 'device-taken';

export function layerOf(path: string): Layer {
  if (path.startsWith('doc/') || path.startsWith('w/')) return 'doc';
  if (path.startsWith('user/')) return 'user';
  if (path.startsWith('sess/')) return 'session';
  return 'system';
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a == null || b == null) return (a ?? null) === (b ?? null); // null and undefined are equal
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

interface Region {
  start: number;
  end: number;
  ins: string;
}

/** The single contiguous region of `base` that was replaced to produce `s`. */
function changeRegion(base: string, s: string): Region {
  let p = 0;
  while (p < base.length && p < s.length && base[p] === s[p]) p++;
  let q = 0;
  while (q < base.length - p && q < s.length - p && base[base.length - 1 - q] === s[s.length - 1 - q]) q++;
  return { start: p, end: base.length - q, ins: s.slice(p, s.length - q) };
}

/**
 * Three-way text merge. If two devices edited *different parts* of the same
 * string concurrently, both edits are kept. Returns null when the edits overlap
 * and a human has to decide.
 */
export function merge3(base: string, a: string, b: string): string | null {
  if (a === b) return a;
  if (a === base) return b;
  if (b === base) return a;
  const ra = changeRegion(base, a);
  const rb = changeRegion(base, b);
  const [x, y] = ra.start <= rb.start ? [ra, rb] : [rb, ra];
  // Same insertion point with both inserting: ambiguous order, ask the human.
  if (x.start === y.start && x.start === x.end && y.start === y.end) return null;
  if (x.end > y.start) return null;
  return base.slice(0, x.start) + x.ins + base.slice(x.end, y.start) + y.ins + base.slice(y.end);
}
