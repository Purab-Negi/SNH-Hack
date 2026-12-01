/**
 * CSV import: parsing and turning rows into a date → value series.
 * Pure functions (no DOM, no engine) so they are unit-tested in tests/csv.test.ts.
 */
import type { DataPoint } from '../../shared/protocol.ts';

export interface ParsedCsv {
  header: string[];
  rows: string[][];
}

/** Picks the delimiter that splits the header line into the most columns. */
export function detectDelimiter(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  return [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
}

/** RFC 4180-style parser: quoted fields, escaped quotes (""), CRLF or LF, blank lines skipped. */
export function parseCsv(text: string): string[][] {
  const delim = detectDelimiter(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((x) => x.trim())) rows.push(row);
    row = [];
    cell = '';
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') {
        quoted = false;
      } else {
        cell += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else {
      cell += c;
    }
  }
  endRow();
  return rows;
}

/** "$1,234.50" → 1234.5. Blank or non-numeric cells are NaN (never 0). */
export function toNumber(s: string): number {
  const cleaned = String(s).replace(/[^0-9.eE+-]/g, '');
  return cleaned === '' ? NaN : Number(cleaned);
}

const pad = (n: number) => String(n).padStart(2, '0');

/**
 * Normalises a date cell to YYYY-MM-DD without timezone drift:
 * ISO dates are taken literally; other formats use the *local* calendar date.
 * Returns null when the cell isn't a date.
 */
export function toDay(raw: string): string | null {
  const s = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const ms = Date.parse(s);
  if (!Number.isFinite(ms)) return null;
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export type Combine = 'sum' | 'avg' | 'last';

/** Rows → series. Rows sharing a date are combined; output is date-sorted when every label is a date. */
export function csvPoints(csv: ParsedCsv, dateCol: string, valueCol: string, combine: Combine = 'sum', max = 1000): DataPoint[] {
  const di = csv.header.indexOf(dateCol);
  const vi = csv.header.indexOf(valueCol);
  if (di < 0 || vi < 0) return [];
  const acc = new Map<string, { sum: number; n: number; last: number }>();
  let allDates = true;
  for (const r of csv.rows) {
    const v = toNumber(r[vi] ?? '');
    if (!Number.isFinite(v)) continue;
    const raw = (r[di] ?? '').trim();
    const day = toDay(raw);
    if (!day) allDates = false;
    const t = day ?? raw;
    const a = acc.get(t) ?? { sum: 0, n: 0, last: 0 };
    a.sum += v;
    a.n++;
    a.last = v;
    acc.set(t, a);
  }
  let pts = [...acc].map(([t, a]) => ({ t, v: combine === 'avg' ? a.sum / a.n : combine === 'last' ? a.last : a.sum }));
  if (allDates) pts = pts.sort((a, b) => (a.t < b.t ? -1 : 1));
  return pts.slice(-max);
}

/** Best guess at which columns hold dates and values, from the first rows. */
export function guessColumns(csv: ParsedCsv): { dateCol: string; valueCol: string } {
  const sample = csv.rows.slice(0, 20);
  const dateCol =
    csv.header.find((_, i) => sample.length > 0 && sample.every((r) => toDay(r[i] ?? '') !== null)) ?? csv.header[0];
  const valueCol =
    csv.header.find((h, i) => h !== dateCol && sample.length > 0 && sample.every((r) => Number.isFinite(toNumber(r[i] ?? '')))) ??
    csv.header[1] ??
    csv.header[0];
  return { dateCol, valueCol };
}
