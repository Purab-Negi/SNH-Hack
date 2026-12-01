/**
 * Hybrid Logical Clock.
 *
 * Every operation is stamped with an HLC so that edits made on different
 * devices — including edits made while offline with skewed wall clocks — can be
 * totally ordered. Encoded as a fixed-width string so plain string comparison
 * gives the correct order: <millis base36>.<counter base36>.<node id>
 */
export type HLC = string;

const MS_W = 9;
const C_W = 5;
const C_MAX = 36 ** C_W - 1;

/**
 * How far ahead of our own wall clock a remote timestamp may be. Real device clocks are
 * NTP-synced to within seconds; anything further ahead is a broken or malicious clock and must
 * not drag every replica's clock into the future (which would make it win every conflict).
 */
export const MAX_DRIFT_MS = 2 * 60_000;

/** True when `h` claims a time too far in the future to trust. */
export function isFromFuture(h: HLC, now = Date.now()): boolean {
  const ms = hlcMillis(h);
  return !Number.isFinite(ms) || ms > now + MAX_DRIFT_MS;
}

export function packHlc(ms: number, c: number, node: string): HLC {
  return `${ms.toString(36).padStart(MS_W, '0')}.${c.toString(36).padStart(C_W, '0')}.${node}`;
}

export function unpackHlc(h: HLC): { ms: number; c: number; node: string } {
  const [a, b, ...rest] = h.split('.');
  return { ms: parseInt(a, 36), c: parseInt(b, 36), node: rest.join('.') };
}

export function hlcMillis(h: HLC): number {
  return unpackHlc(h).ms;
}

export class Clock {
  node: string;
  private ms = 0;
  private c = 0;

  constructor(node: string) {
    this.node = node.replace(/[^a-zA-Z0-9_-]/g, '');
  }

  /** Stamp a new local event. */
  now(): HLC {
    const t = Date.now();
    if (t > this.ms) {
      this.ms = t;
      this.c = 0;
    } else {
      this.c++;
    }
    this.carry();
    return packHlc(this.ms, this.c, this.node);
  }

  /** Merge a remote timestamp so our next stamp is causally after it. */
  recv(h: HLC): void {
    const r = unpackHlc(h);
    const t = Date.now();
    if (!Number.isFinite(r.ms) || !Number.isFinite(r.c) || isFromFuture(h, t)) return;
    const m = Math.max(t, this.ms, r.ms);
    if (m === this.ms && m === r.ms) this.c = Math.max(this.c, r.c) + 1;
    else if (m === this.ms) this.c++;
    else if (m === r.ms) this.c = r.c + 1;
    else this.c = 0;
    this.ms = m;
    this.carry();
  }

  /** Keep the counter fixed-width: on overflow, move to the next millisecond instead. */
  private carry(): void {
    if (this.c > C_MAX) {
      this.ms++;
      this.c = 0;
    }
  }

  peek(): HLC {
    return packHlc(this.ms, this.c, this.node);
  }
}
