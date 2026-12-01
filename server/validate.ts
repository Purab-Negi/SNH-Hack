/**
 * Runtime validation for everything that arrives over the network.
 * TypeScript types vanish at runtime, so the sync server never trusts message shape:
 * anything malformed is dropped instead of reaching the sequencer (or crashing it).
 */
import type { IncomingMessage } from 'node:http';
import type { ClientMsg, ClientOp } from '../shared/protocol.ts';

/** A validated frame. For op batches, invalid ops are split out so the server can reject them by id. */
export type ParsedMsg = Extract<ClientMsg, { t: 'hello' }> | { t: 'ops'; ops: ClientOp[]; invalid: ClientOp[] };

export const LIMITS = {
  /** Largest WebSocket frame accepted (bytes). */
  maxPayload: 2 * 1024 * 1024,
  /** Largest single op value once serialised (bytes) — a parsed CSV in the wizard is the biggest. */
  maxValueBytes: 1024 * 1024,
  maxOpsPerMessage: 500,
  maxPathLength: 256,
} as const;

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const HLC = /^[0-9a-z]{9}\.[0-9a-z]{5}\.[A-Za-z0-9_-]{1,64}$/;
const PATH_HEADS = new Set(['doc', 'w', 'user', 'sess', 'acl', 'conf', 'revoked', 'data']);
const SEGMENT = /^[\w\-.~:@]+$/;

const isStr = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max;
const isSeq = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

export function isValidPath(p: unknown): p is string {
  if (!isStr(p, LIMITS.maxPathLength)) return false;
  const parts = p.split('/');
  return parts.length >= 2 && PATH_HEADS.has(parts[0]) && parts.every((s) => SEGMENT.test(s));
}

export function isValidOp(o: unknown): o is ClientOp {
  if (!o || typeof o !== 'object') return false;
  const op = o as Record<string, unknown>;
  if (!isStr(op.id, 100) || !isStr(op.hlc, 100) || !HLC.test(op.hlc as string)) return false;
  if (!isStr(op.device, 40) || !ID.test(op.device as string)) return false;
  if (!isStr(op.user, 40) || !ID.test(op.user as string)) return false;
  if (!isValidPath(op.path) || !isSeq(op.seenSeq) || !('value' in op)) return false;
  const size = JSON.stringify(op.value ?? null).length;
  return size <= LIMITS.maxValueBytes;
}

/** Parse and validate one client frame. Returns null for anything malformed. */
export function parseClientMsg(raw: string): ParsedMsg | null {
  let m: unknown;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!m || typeof m !== 'object') return null;
  const msg = m as Record<string, unknown>;
  if (msg.t === 'hello') {
    const ok =
      isStr(msg.ws, 40) &&
      isStr(msg.device, 40) &&
      ID.test(msg.device as string) &&
      isStr(msg.user, 40) &&
      ID.test(msg.user as string) &&
      isStr(msg.name, 60) &&
      isStr(msg.kind, 20) &&
      isSeq(msg.lastSeq);
    return ok ? (msg as unknown as ParsedMsg) : null;
  }
  if (msg.t === 'ops') {
    if (!Array.isArray(msg.ops) || msg.ops.length > LIMITS.maxOpsPerMessage) return null;
    const ops: ClientOp[] = [];
    const invalid: ClientOp[] = [];
    for (const o of msg.ops as unknown[]) {
      if (isValidOp(o)) ops.push(o);
      else if (o && typeof o === 'object' && isStr((o as { id?: unknown }).id, 100))
        invalid.push(stub(o as Record<string, unknown>));
    }
    return { t: 'ops', ops, invalid };
  }
  return null;
}

/** A safe, minimal echo of an invalid op: enough for the client to drop it from its outbox. */
function stub(o: Record<string, unknown>): ClientOp {
  const str = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');
  return {
    id: str(o.id, 100),
    device: str(o.device, 40),
    user: str(o.user, 40),
    hlc: str(o.hlc, 100),
    path: str(o.path, LIMITS.maxPathLength) || 'invalid/op',
    value: null,
    seenSeq: 0,
  };
}

/**
 * Cross-site WebSocket hijacking guard: a browser page on another origin must not be able
 * to open a sync socket. Non-browser clients (no Origin header) and same-host pages are allowed,
 * plus any origin listed in CONTINUUM_ALLOWED_ORIGINS (comma-separated).
 */
export function isAllowedOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  const extra = (process.env.CONTINUUM_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (extra.includes(origin)) return true;
  try {
    return new URL(origin).host === req.headers.host;
  } catch {
    return false;
  }
}

/** Simple per-connection rate limit: at most `max` messages per `windowMs`. */
export function rateLimiter(max = 400, windowMs = 10_000): () => boolean {
  let windowStart = Date.now();
  let count = 0;
  return () => {
    const now = Date.now();
    if (now - windowStart > windowMs) {
      windowStart = now;
      count = 0;
    }
    return ++count <= max;
  };
}
