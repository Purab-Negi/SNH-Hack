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
    return packHlc(this.ms, this.c, this.node);
  }

  /** Merge a remote timestamp so our next stamp is causally after it. */
  recv(h: HLC): void {
    const r = unpackHlc(h);
    if (!Number.isFinite(r.ms)) return;
    const t = Date.now();
    const m = Math.max(t, this.ms, r.ms);
    if (m === this.ms && m === r.ms) this.c = Math.max(this.c, r.c) + 1;
    else if (m === this.ms) this.c++;
    else if (m === r.ms) this.c = r.c + 1;
    else this.c = 0;
    this.ms = m;
  }

  peek(): HLC {
    return packHlc(this.ms, this.c, this.node);
  }
}
