/**
 * Real data connectors.
 *
 * The server fetches each connected source on its refresh interval and writes
 * the normalised series into the event log as a system op (data/<id>). So:
 *   • every device renders identical numbers,
 *   • an offline device still has the last data it synced,
 *   • time travel shows exactly what a chart said at that moment.
 *
 * Public sources need no API key. "Any JSON API" is fetched server-side behind
 * an SSRF guard (public http/https hosts only, size + time limits).
 */
import dns from 'node:dns/promises';
import net from 'node:net';
import type { DataPoint, SourceConfig, SourceData } from '../shared/protocol.ts';

const UA = 'Continuum-dashboard/1.0';
const MAX_POINTS = 400;
const MAX_BYTES = 2_000_000;

const day = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000);
const clampDays = (v: unknown, def: number, max: number) => Math.max(2, Math.min(max, Number(v) || def));
const cap = (pts: DataPoint[]) => pts.filter((p) => Number.isFinite(p.v)).slice(-MAX_POINTS);
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export const INTERVAL_MS: Record<string, number> = {
  '15m': 15 * 60_000,
  '1h': 3_600_000,
  '6h': 6 * 3_600_000,
  '1d': 86_400_000,
};

async function getJson(url: string, noRedirects = false): Promise<unknown> {
  const r = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/json' },
    signal: AbortSignal.timeout(10_000),
    // user-supplied URLs must not be redirected around the SSRF guard
    redirect: noRedirects ? 'error' : 'follow',
  });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  const text = await r.text();
  if (text.length > MAX_BYTES) throw new Error('Response is too large (over 2 MB)');
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('Response is not JSON');
  }
}

// ------------------------------------------------------------------ SSRF guard
function privateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    );
  }
  const v = ip.toLowerCase();
  return v === '::1' || v === '::' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('::ffff:');
}

async function assertPublicUrl(raw: string): Promise<URL> {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error('That isn’t a valid URL');
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error('Only http(s) URLs are allowed');
  if (u.username || u.password) throw new Error('URLs with credentials are not allowed');
  const addrs = await dns.lookup(u.hostname, { all: true }).catch(() => []);
  if (!addrs.length) throw new Error(`Can’t resolve ${u.hostname}`);
  if (addrs.some((a) => privateIp(a.address))) throw new Error('Private / local network addresses are blocked');
  return u;
}

/** Walk "data.items" or "results.0.series" into a JSON value. */
function walk(root: unknown, path: string): unknown {
  if (!path.trim()) return root;
  let cur: unknown = root;
  for (const k of path.split('.').filter(Boolean)) {
    if (cur == null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

function num(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Number(v.replace(/[^0-9.eE+-]/g, ''));
  return NaN;
}

function stamp(v: unknown, i: number): string {
  if (typeof v === 'number') {
    const ms = v > 1e12 ? v : v > 1e9 ? v * 1000 : NaN;
    return Number.isFinite(ms) ? day(new Date(ms)) : String(i + 1);
  }
  if (typeof v === 'string') {
    const t = Date.parse(v);
    return Number.isFinite(t) ? day(new Date(t)) : v;
  }
  return String(i + 1);
}

// ------------------------------------------------------------------ connectors
type Fetcher = (p: Record<string, string>) => Promise<Omit<SourceData, 'fetchedAt'>>;

const CONNECTORS: Record<string, Fetcher> = {
  async crypto(p) {
    const coin = (p.coin || 'bitcoin').toLowerCase().replace(/[^a-z0-9-]/g, '');
    const days = clampDays(p.days, 90, 365);
    const j = (await getJson(
      `https://api.coingecko.com/api/v3/coins/${coin}/market_chart?vs_currency=usd&days=${days}&interval=daily`,
    )) as { prices?: [number, number][] };
    if (!j.prices?.length) throw new Error(`No prices for “${coin}”`);
    const byDay = new Map<string, number>();
    for (const [ms, v] of j.prices) byDay.set(day(new Date(ms)), v);
    return {
      points: cap([...byDay].map(([t, v]) => ({ t, v }))),
      unit: 'usd',
      label: `${title(coin)} price`,
      origin: 'CoinGecko',
    };
  },

  async fx(p) {
    const base = (p.base || 'USD')
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .slice(0, 3);
    const quote = (p.quote || 'INR')
      .toUpperCase()
      .replace(/[^A-Z]/g, '')
      .slice(0, 3);
    const days = clampDays(p.days, 90, 730);
    const j = (await getJson(`https://api.frankfurter.dev/v1/${day(daysAgo(days))}..?from=${base}&to=${quote}`)) as {
      rates?: Record<string, Record<string, number>>;
    };
    const pts = Object.entries(j.rates ?? {}).map(([t, r]) => ({ t, v: r[quote] }));
    if (!pts.length) throw new Error(`No rates for ${base}→${quote}`);
    return { points: cap(pts), unit: 'rate', label: `${base} → ${quote}`, origin: 'Frankfurter · ECB reference rates' };
  },

  async npm(p) {
    const pkg = (p.pkg || 'react').trim().toLowerCase();
    if (!/^(@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(pkg)) throw new Error('That isn’t a valid npm package name');
    const days = clampDays(p.days, 90, 365);
    const j = (await getJson(`https://api.npmjs.org/downloads/range/${day(daysAgo(days))}:${day(daysAgo(1))}/${pkg}`)) as {
      downloads?: { day: string; downloads: number }[];
      error?: string;
    };
    if (j.error || !j.downloads?.length) throw new Error(j.error ?? `No downloads for ${pkg}`);
    return {
      points: cap(j.downloads.map((d) => ({ t: d.day, v: d.downloads }))),
      unit: 'count',
      label: `${pkg} downloads / day`,
      origin: 'npm registry',
    };
  },

  async weather(p) {
    const city = (p.city || 'Mumbai').trim();
    const days = clampDays(p.days, 30, 92);
    const g = (await getJson(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=1`)) as {
      results?: { name: string; latitude: number; longitude: number; country_code?: string }[];
    };
    const loc = g.results?.[0];
    if (!loc) throw new Error(`Can’t find a place called “${city}”`);
    const j = (await getJson(
      `https://api.open-meteo.com/v1/forecast?latitude=${loc.latitude}&longitude=${loc.longitude}&daily=temperature_2m_max&past_days=${days}&forecast_days=1&timezone=auto`,
    )) as { daily?: { time: string[]; temperature_2m_max: (number | null)[] } };
    const t = j.daily?.time ?? [];
    const v = j.daily?.temperature_2m_max ?? [];
    return {
      points: cap(t.map((d, i) => ({ t: d, v: v[i] ?? NaN }))),
      unit: 'celsius',
      label: `${loc.name} max temp`,
      origin: 'Open-Meteo',
    };
  },

  async wiki(p) {
    const article = (p.article || 'Artificial_intelligence').trim().replace(/ /g, '_');
    const days = clampDays(p.days, 30, 365);
    const f = (d: Date) => day(d).replace(/-/g, '');
    const j = (await getJson(
      `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/${encodeURIComponent(article)}/daily/${f(daysAgo(days))}/${f(daysAgo(1))}`,
    )) as { items?: { timestamp: string; views: number }[] };
    if (!j.items?.length) throw new Error(`No page views for “${article}”`);
    return {
      points: cap(
        j.items.map((it) => ({
          t: `${it.timestamp.slice(0, 4)}-${it.timestamp.slice(4, 6)}-${it.timestamp.slice(6, 8)}`,
          v: it.views,
        })),
      ),
      unit: 'count',
      label: `“${article.replace(/_/g, ' ')}” views / day`,
      origin: 'Wikimedia',
    };
  },

  async rest(p) {
    const u = await assertPublicUrl(p.url ?? '');
    const j = await getJson(u.toString(), true);
    const target = walk(j, p.path ?? '');
    let pts: DataPoint[] = [];
    if (Array.isArray(target)) {
      pts = target.map((item, i) =>
        typeof item === 'number' || typeof item === 'string'
          ? { t: String(i + 1), v: num(item) }
          : Array.isArray(item)
            ? { t: stamp(item[0], i), v: num(item[1]) }
            : {
                t: p.dateField ? stamp(walk(item, p.dateField), i) : String(i + 1),
                v: num(walk(item, p.valueField ?? 'value')),
              },
      );
    } else if (target && typeof target === 'object') {
      // { "2026-11-01": 12, ... } or { "2026-11-01": { "INR": 94.9 } }
      pts = Object.entries(target as Record<string, unknown>).map(([k, v], i) => ({
        t: stamp(k, i),
        v: typeof v === 'object' && v ? num(p.valueField ? walk(v, p.valueField) : Object.values(v)[0]) : num(v),
      }));
    } else {
      throw new Error(p.path ? `Nothing found at “${p.path}”` : 'The response is not a list or an object');
    }
    pts = cap(pts);
    if (pts.length < 2) throw new Error('Found fewer than 2 numeric values. Check the value field.');
    return { points: pts, unit: (p.unit as SourceData['unit']) || 'number', label: p.label || u.hostname, origin: u.hostname };
  },
};

export async function fetchSource(cfg: Pick<SourceConfig, 'kind' | 'params'>): Promise<SourceData> {
  const fn = Object.hasOwn(CONNECTORS, cfg.kind) ? CONNECTORS[cfg.kind] : undefined; // never a prototype key like "constructor"
  if (!fn) throw new Error(`Unknown source type “${cfg.kind}”`);
  const r = await fn(cfg.params ?? {});
  return { ...r, fetchedAt: Date.now() };
}

/**
 * Shared, short-lived cache in front of every upstream API. Previews in the wizard and the
 * pollers of every workspace that uses the same source share one request (and concurrent
 * callers share the same in-flight request), so cost scales with distinct sources, not workspaces.
 */
const cache = new Map<string, { at: number; data: Promise<SourceData> }>();
export function fetchCached(cfg: Pick<SourceConfig, 'kind' | 'params'>, maxAgeMs = 60_000): Promise<SourceData> {
  const key = JSON.stringify([cfg.kind, cfg.params]);
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < maxAgeMs) return hit.data;
  const data = fetchSource(cfg);
  cache.set(key, { at: Date.now(), data });
  data.catch(() => cache.delete(key)); // never cache a failure
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return data;
}

export const previewSource = (cfg: Pick<SourceConfig, 'kind' | 'params'>) => fetchCached(cfg);
