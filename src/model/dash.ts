/** Dashboard domain model, derived purely from the synced state map. */
import type { Engine } from '../sync/engine.ts';
import type { Conflict, DataPoint, SourceConfig, SourceData, Unit } from '../../shared/protocol.ts';

export type Kind = 'kpi' | 'line' | 'bar' | 'table';
export const KINDS: { id: Kind; label: string }[] = [
  { id: 'kpi', label: 'KPI' },
  { id: 'line', label: 'Line' },
  { id: 'bar', label: 'Bars' },
  { id: 'table', label: 'Table' },
];

export const COLORS = ['indigo', 'teal', 'sky', 'violet', 'amber', 'rose'] as const;
/** Stored keys stay stable for existing data; these are the names of the current palette. */
export const COLOR_LABELS: Record<string, string> = {
  indigo: 'Lime',
  teal: 'Mint',
  sky: 'Sky',
  violet: 'Sand',
  amber: 'Ember',
  rose: 'Coral',
};

export interface MetricDef {
  label: string;
  base: number;
  vol: number;
  fmt: (n: number) => string;
  /** Is up good? Used to colour deltas. */
  up: boolean;
}

const money = (n: number) =>
  n >= 1e6 ? `$${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `$${(n / 1e3).toFixed(1)}k` : `$${n.toFixed(0)}`;
const count = (n: number) => (n >= 1e3 ? `${(n / 1e3).toFixed(1)}k` : n.toFixed(0));

export const METRICS: Record<string, MetricDef> = {
  revenue: { label: 'Revenue', base: 182000, vol: 0.09, fmt: money, up: true },
  orders: { label: 'Orders', base: 4200, vol: 0.1, fmt: count, up: true },
  users: { label: 'Active users', base: 23800, vol: 0.06, fmt: count, up: true },
  churn: { label: 'Churn rate', base: 3.4, vol: 0.12, fmt: (n) => `${n.toFixed(2)}%`, up: false },
  latency: { label: 'p95 latency', base: 240, vol: 0.15, fmt: (n) => `${n.toFixed(0)} ms`, up: false },
  failed: { label: 'Failed payments', base: 86, vol: 0.3, fmt: count, up: false },
};

export const FIELDS = ['title', 'kind', 'source', 'metric', 'color', 'span', 'target'] as const;
export type Field = (typeof FIELDS)[number];

export interface Widget {
  id: string;
  exists: boolean;
  title: string;
  kind: Kind;
  metric: string;
  color: string;
  span: number;
  order: number;
  target?: number;
  /** id of a connected data source; empty = sample data */
  source?: string;
}

type Get = (path: string) => unknown;

export function widgetIds(paths: Iterable<string>): string[] {
  const ids = new Set<string>();
  for (const p of paths) {
    const m = /^w\/([^/]+)\//.exec(p);
    if (m) ids.add(m[1]);
  }
  return [...ids];
}

export function readWidget(get: Get, id: string): Widget {
  return {
    id,
    exists: get(`w/${id}/exists`) === true,
    title: (get(`w/${id}/title`) as string) ?? 'Untitled',
    kind: ((get(`w/${id}/kind`) as Kind) ?? 'kpi') as Kind,
    metric: (get(`w/${id}/metric`) as string) ?? 'revenue',
    color: (get(`w/${id}/color`) as string) ?? 'indigo',
    span: Number(get(`w/${id}/span`) ?? 1),
    order: Number(get(`w/${id}/order`) ?? 0),
    target: (get(`w/${id}/target`) as number | undefined) ?? undefined,
    source: (get(`w/${id}/source`) as string | undefined) || undefined,
  };
}

export function listWidgets(get: Get, paths: Iterable<string>, includeDeleted = false): Widget[] {
  return widgetIds(paths)
    .map((id) => readWidget(get, id))
    .filter((w) => includeDeleted || w.exists)
    .sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
}

export function widgets(e: Engine, includeDeleted = false): Widget[] {
  return listWidgets((p) => e.get(p), e.keys('w/'), includeDeleted);
}

/** Unsaved draft value for one field of one widget (undefined = no draft). */
export function draftOf(e: Engine, id: string, f: Field): unknown {
  return e.get(e.up(`draft/${id}/${f}`));
}

export function draftDiff(e: Engine, id: string): Field[] {
  const w = readWidget((p) => e.get(p), id);
  return FIELDS.filter((f) => {
    const d = draftOf(e, id, f);
    return d !== undefined && String(d) !== String(w[f] ?? '');
  });
}

/** Everything this person has started but not finished, across all devices. */
export function unfinishedWork(e: Engine) {
  const drafts = widgetIds(e.keys(e.up('draft/')).map((k) => k.replace(e.up('draft/'), 'w/'))).filter(
    (id) => draftDiff(e, id).length > 0,
  );
  const wizardStep = e.get<number>(e.up('wizard/step'));
  const addForm = ['title', 'kind', 'metric'].some((k) => e.get(e.up(`addw/${k}`)) !== undefined);
  const rescued = e.keys(e.up('rescued/')).filter((k) => e.get(k) !== undefined);
  return { drafts, wizard: wizardStep !== undefined, addForm, rescued };
}

/** Deterministic demo data per metric (so every device renders identical charts). */
export function series(metric: string, n = 12): number[] {
  const def = METRICS[metric] ?? METRICS.revenue;
  let h = 2166136261;
  for (const ch of metric) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  let s = h >>> 0;
  const rnd = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: number[] = [];
  let v = def.base * 0.78;
  for (let i = 0; i < n; i++) {
    v = v * (1 + (rnd() - 0.42) * def.vol);
    out.push(v);
  }
  return out;
}

export const REGIONS = ['North America', 'Europe', 'India', 'Southeast Asia', 'LATAM'];

/** Plain-language names for widget fields (shown in conflicts, toasts, undo labels). */
export const FIELD_LABEL: Record<string, string> = {
  title: 'title',
  kind: 'chart type',
  source: 'data source',
  metric: 'metric',
  color: 'colour',
  span: 'width',
  target: 'target',
  order: 'position',
};
const SPAN_LABEL: Record<number, string> = { 1: '¼ width', 2: 'half width', 3: '¾ width', 4: 'full width' };
const KIND_LABEL: Record<string, string> = { kpi: 'KPI', line: 'line chart', bar: 'bar chart', table: 'table' };

export function labelForPath(e: Engine, path: string): string {
  const m = /^w\/([^/]+)\/([^/]+)$/.exec(path);
  if (m) {
    const t = e.get<string>(`w/${m[1]}/title`) ?? m[1];
    return m[2] === 'exists' ? `“${t}” widget` : `“${t}” · ${FIELD_LABEL[m[2]] ?? m[2]}`;
  }
  if (path === 'doc/title') return 'Dashboard title';
  if (path === 'doc/source') return 'Data source';
  return path;
}

export const STAGES = [
  { id: 'connect', label: 'Connect data' },
  { id: 'build', label: 'Build dashboard' },
  { id: 'publish', label: 'Review & publish' },
] as const;
export type StageId = (typeof STAGES)[number]['id'];

export function stageLabel(s: unknown): string {
  return STAGES.find((x) => x.id === s)?.label ?? 'Connect data';
}

// ------------------------------------------------------------------ real data
const compact = (n: number) => {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(1)}k`;
  if (a >= 100) return n.toFixed(0);
  return n.toFixed(a < 1 ? 3 : 2);
};

export function formatter(unit: Unit | undefined): (n: number) => string {
  switch (unit) {
    case 'usd':
      return (n) =>
        Math.abs(n) >= 1e4 ? `$${compact(n)}` : `$${n.toLocaleString('en-US', { maximumFractionDigits: n < 10 ? 4 : 2 })}`;
    case 'rate':
      return (n) => n.toFixed(n < 10 ? 4 : 2);
    case 'celsius':
      return (n) => `${n.toFixed(1)}°C`;
    case 'percent':
      return (n) => `${n.toFixed(2)}%`;
    default:
      return compact;
  }
}

export interface Series {
  values: number[];
  labels: string[];
  fmt: (n: number) => string;
  /** is "up" good for the delta colour? */
  up: boolean;
  real: boolean;
  label: string;
  origin?: string;
  fetchedAt?: number;
  error?: string;
  /** a live source that hasn't delivered data yet */
  loading?: boolean;
}

export function sourcesOf(get: Get, paths: Iterable<string>): SourceConfig[] {
  const out: SourceConfig[] = [];
  for (const p of paths) {
    if (!p.startsWith('doc/sources/')) continue;
    const c = get(p) as SourceConfig | undefined;
    if (c) out.push(c);
  }
  return out.sort((a, b) => a.at - b.at);
}

export function connectedSources(e: Engine): SourceConfig[] {
  return sourcesOf((p) => e.get(p), e.keys('doc/sources/'));
}

/** The numbers a widget shows: its source's real series, or clearly-labelled sample data. */
export function seriesFor(get: Get, w: Widget, n = 12): Series {
  if (w.source) {
    const cfg = get(`doc/sources/${w.source}`) as SourceConfig | undefined;
    const data = get(`data/${w.source}`) as SourceData | undefined;
    const pts: DataPoint[] = cfg?.kind === 'csv' ? (cfg.points ?? []) : (data?.points ?? []);
    const unit = cfg?.kind === 'csv' || cfg?.kind === 'rest' ? (cfg.unit ?? 'number') : data?.unit;
    const origin = cfg?.kind === 'csv' ? `CSV · ${cfg.params.file ?? 'upload'}` : data?.origin;
    if (cfg && pts.length >= 2) {
      const take = w.kind === 'bar' ? 12 : w.kind === 'kpi' ? 14 : w.kind === 'table' ? 6 : pts.length;
      const slice = pts.slice(-take);
      return {
        values: slice.map((p) => p.v),
        labels: slice.map((p) => p.t),
        fmt: formatter(unit),
        up: !/temp/i.test(cfg.label),
        real: true,
        label: cfg.label,
        origin,
        fetchedAt: cfg.kind === 'csv' ? cfg.at : data?.fetchedAt,
        error: data?.error,
      };
    }
    if (cfg) {
      return {
        values: [],
        labels: [],
        fmt: formatter(unit),
        up: true,
        real: true,
        label: cfg.label,
        origin,
        error: data?.error,
        loading: !data?.error,
      };
    }
  }
  const def = METRICS[w.metric] ?? METRICS.revenue;
  const values = series(w.metric, n);
  return { values, labels: values.map((_, i) => String(i + 1)), fmt: def.fmt, up: def.up, real: false, label: def.label };
}

// ------------------------------------------------------------------ workflow status
export function openConflicts(e: Engine): Conflict[] {
  return e
    .keys('conf/')
    .map((k) => e.get<Conflict>(k))
    .filter((c): c is Conflict => !!c && c.status === 'open');
}

export function stageDone(e: Engine, s: StageId): boolean {
  if (s === 'connect') return !!e.get('doc/source') || e.keys('doc/sources/').some((k) => e.get(k));
  if (s === 'build') return widgets(e).length > 0 && unfinishedWork(e).drafts.length === 0;
  return !!e.get('doc/published');
}

/** Human name for a device id, as seen from this device. */
export function deviceName(e: Engine, device: string): string {
  if (device === e.me.device) return 'You';
  if (device === 'server') return 'Template';
  return e.get<string>(`sess/${device}/name`) ?? device;
}

/** Short, single-line rendering of any stored value for inspector/conflict UIs. */
/** A value as a person would say it, given where it lives ("full width", not 4). */
export function describeValue(e: Engine, path: string, v: unknown): string {
  const field = /^w\/[^/]+\/([^/]+)$/.exec(path)?.[1];
  if (field === 'span' && typeof v === 'number') return SPAN_LABEL[v] ?? `${v}/4 width`;
  if (field === 'kind' && typeof v === 'string') return KIND_LABEL[v] ?? v;
  if (field === 'color' && typeof v === 'string') return COLOR_LABELS[v] ?? v;
  if (field === 'exists') return v === false ? 'deleted' : 'restored';
  if (field === 'source' && typeof v === 'string') return e.get<SourceConfig>(`doc/sources/${v}`)?.label ?? v;
  return fmtValue(v);
}

export function fmtValue(v: unknown): string {
  if (v === null || v === undefined) return '∅';
  if (typeof v === 'string') return `“${v.length > 48 ? v.slice(0, 46) + '…' : v}”`;
  if (typeof v === 'object') {
    const s = JSON.stringify(v);
    return s.length > 56 ? s.slice(0, 54) + '…' : s;
  }
  return String(v);
}
