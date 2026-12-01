/**
 * Step 1 — connect real data.
 *
 * Public sources need no key; "Any JSON API" and "CSV file" bring your own data.
 * Like every other workflow here, the half-finished wizard (including a parsed
 * CSV) lives in the person's synced USER layer: start on the laptop, finish on
 * the tablet.
 */
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  Bitcoin,
  BookOpen,
  Check,
  CircleAlert,
  CloudSun,
  FileSpreadsheet,
  Globe,
  Loader,
  Package,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEngine } from '../sync/instance.ts';
import type { DataPoint, SourceConfig, SourceData, SourceKind, Unit } from '../../shared/protocol.ts';
import { KINDS, connectedSources, deviceName, formatter, widgets, type Kind } from '../model/dash.ts';
import { gsap, reducedMotion, useReveal } from '../motion.ts';
import { historyGroup } from '../sync/history.ts';
import { timeAgo } from '../handoff.ts';
import { Line } from './Widgets.tsx';
import { csvPoints, guessColumns, parseCsv, type Combine } from '../model/csv.ts';

const SOURCES: { id: SourceKind; label: string; hint: string; icon: ReactNode }[] = [
  { id: 'crypto', label: 'Crypto price', hint: 'CoinGecko · no key', icon: <Bitcoin size={20} /> },
  { id: 'fx', label: 'Exchange rate', hint: 'ECB reference rates', icon: <ArrowLeftRight size={20} /> },
  { id: 'npm', label: 'npm downloads', hint: 'Package popularity', icon: <Package size={20} /> },
  { id: 'weather', label: 'Weather', hint: 'Open-Meteo · any city', icon: <CloudSun size={20} /> },
  { id: 'wiki', label: 'Wikipedia views', hint: 'Attention on any topic', icon: <BookOpen size={20} /> },
  { id: 'rest', label: 'Any JSON API', hint: 'Your own endpoint', icon: <Globe size={20} /> },
  { id: 'csv', label: 'CSV file', hint: 'Your own business data', icon: <FileSpreadsheet size={20} /> },
];

const DEFAULTS: Record<SourceKind, Record<string, string>> = {
  crypto: { coin: 'solana', days: '90' },
  fx: { base: 'EUR', quote: 'USD', days: '90' },
  npm: { pkg: 'vue', days: '90' },
  weather: { city: 'Bengaluru', days: '30' },
  wiki: { article: 'Cricket', days: '30' },
  rest: {
    url: 'https://api.npmjs.org/downloads/range/last-month/svelte',
    path: 'downloads',
    dateField: 'day',
    valueField: 'downloads',
    unit: 'number',
  },
  csv: { dateCol: '', valueCol: '', combine: 'sum', unit: 'number' },
};

const icon = (k: SourceKind) => SOURCES.find((s) => s.id === k)?.icon;

// ------------------------------------------------------------------ live preview
type Preview = { state: 'idle' | 'loading' | 'ok' | 'error' | 'offline'; data?: SourceData; error?: string };

function usePreview(kind: SourceKind | undefined, params: Record<string, string>, online: boolean): Preview {
  const [p, setP] = useState<Preview>({ state: 'idle' });
  const key = JSON.stringify([kind, params]);
  useEffect(() => {
    if (!kind || kind === 'csv') return;
    if (!online) return setP({ state: 'offline' });
    setP((x) => ({ ...x, state: 'loading' }));
    let live = true;
    const t = setTimeout(() => {
      fetch('/api/preview', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ kind, params }),
      })
        .then(async (r) => {
          const j = await r.json();
          if (!live) return;
          if (!r.ok) setP({ state: 'error', error: j.error ?? 'Preview failed' });
          else setP({ state: 'ok', data: j as SourceData });
        })
        .catch(() => live && setP({ state: 'offline' }));
    }, 650);
    return () => {
      live = false;
      clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, online]);
  return p;
}

// ------------------------------------------------------------------ component
export function ConnectStage() {
  const e = useEngine();
  const w = (k: string) => e.up(`wizard/${k}`);
  const canEdit = e.canEdit();
  const step = e.get<number>(w('step')) ?? 0;
  const kind = e.get<SourceKind>(w('kind'));
  const params: Record<string, string> = {
    ...(kind ? DEFAULTS[kind] : {}),
    ...(e.get<Record<string, string>>(w('params')) ?? {}),
  };
  const csv = e.get<{ file: string; header: string[]; rows: string[][] }>(w('csv'));
  const setParam = (k: string, v: string) => e.set(w('params'), { ...params, [k]: v });
  const go = (n: number) => e.set(w('step'), n);
  const online = e.status === 'online';
  const preview = usePreview(kind, params, online);

  const csvPts = kind === 'csv' && csv ? csvPoints(csv, params.dateCol, params.valueCol, params.combine as Combine) : [];
  const pts: DataPoint[] = kind === 'csv' ? csvPts : (preview.data?.points ?? []);
  const unit: Unit | undefined = kind === 'csv' || kind === 'rest' ? (params.unit as Unit) : preview.data?.unit;
  const fmt = formatter(unit);
  const ready = kind === 'csv' ? csvPts.length >= 2 : preview.state === 'ok' || preview.state === 'offline';
  const suggested =
    kind === 'csv'
      ? `${params.valueCol || 'Value'}${csv ? ` · ${csv.file}` : ''}`
      : (preview.data?.label ?? SOURCES.find((s) => s.id === kind)?.label ?? '');

  const label = e.get<string>(w('label')) ?? '';
  const interval = e.get<SourceConfig['interval']>(w('interval')) ?? '1h';
  const addWidget = e.get<boolean>(w('addWidget')) ?? true;
  const widgetKind = e.get<Kind>(w('widgetKind')) ?? 'line';

  const reset = () =>
    ['step', 'kind', 'params', 'csv', 'label', 'interval', 'addWidget', 'widgetKind'].forEach((k) => e.set(w(k), null));

  const connect = () => {
    if (!kind) return;
    const name = label.trim() || suggested;
    const id = `${kind}-${Date.now().toString(36)}`;
    const cfg: SourceConfig = {
      id,
      kind,
      label: name,
      params: kind === 'csv' ? { ...params, file: csv?.file ?? 'upload.csv' } : params,
      interval,
      unit,
      points: kind === 'csv' ? csvPts : undefined,
      origin: kind === 'csv' ? 'CSV upload' : preview.data?.origin,
      createdBy: e.me.name,
      at: Date.now(),
    };
    let wid: string | null = null;
    historyGroup(`connecting “${name}”`, () => {
      e.set(`doc/sources/${id}`, cfg);
      e.set('doc/source', { type: kind, label: name });
      if (addWidget) {
        wid = `w${Date.now().toString(36)}`;
        const maxOrder = Math.max(0, ...widgets(e).map((x) => x.order));
        e.set(`w/${wid}/exists`, true);
        e.set(`w/${wid}/title`, name);
        e.set(`w/${wid}/kind`, widgetKind);
        e.set(`w/${wid}/source`, id);
        e.set(`w/${wid}/metric`, 'revenue');
        e.set(`w/${wid}/color`, 'indigo');
        e.set(`w/${wid}/span`, widgetKind === 'kpi' ? 1 : widgetKind === 'table' ? 4 : 2);
        e.set(`w/${wid}/order`, maxOrder + 10);
      }
    });
    reset();
    e.setSess('stage', 'build');
    if (wid) e.setSess('selected', wid);
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    const rows = parseCsv(await f.text());
    if (rows.length < 3) return alert('That file needs a header row and at least two data rows.');
    const [header, ...body] = rows;
    const clean = (r: string[]) => r.slice(0, 20).map((c) => c.slice(0, 60));
    const h = clean(header).map((x, i) => x.trim() || `Column ${i + 1}`);
    const data = body.slice(0, 1500).map(clean);
    const { dateCol, valueCol } = guessColumns({ header: h, rows: data });
    // Stay under the server's 1 MB per-change limit: very large files keep their most recent rows.
    let kept = data;
    while (kept.length > 50 && JSON.stringify(kept).length > 900_000) kept = kept.slice(Math.floor(kept.length / 2));
    e.set(w('csv'), { file: f.name, header: h, rows: kept });
    e.set(w('params'), { ...DEFAULTS.csv, dateCol, valueCol });
  };

  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!body.current || reducedMotion) return;
    const tw = gsap.from(body.current.children, {
      x: 40,
      opacity: 0,
      duration: 0.6,
      stagger: 0.05,
      ease: 'power3.out',
      clearProps: 'transform,opacity',
    });
    return () => {
      tw.kill();
    };
  }, [step]);

  const field = (k: string, lbl: string, ph?: string, list?: string[]) => (
    <label className="field">
      <span>{lbl}</span>
      <input
        data-sync={`${w('params')}.${k}`}
        value={params[k] ?? ''}
        placeholder={ph}
        list={list ? `dl-${k}` : undefined}
        onChange={(ev) => setParam(k, ev.target.value)}
      />
      {list && (
        <datalist id={`dl-${k}`}>
          {list.map((x) => (
            <option key={x} value={x} />
          ))}
        </datalist>
      )}
    </label>
  );
  const seg = (k: string, lbl: string, opts: [string, string][]) => (
    <div className="field">
      <span>{lbl}</span>
      <div className="seg">
        {opts.map(([v, l]) => (
          <button key={v} className={params[k] === v ? 'on' : ''} onClick={() => setParam(k, v)}>
            {l}
          </button>
        ))}
      </div>
    </div>
  );
  const unitSeg = seg('unit', 'Format', [
    ['number', '1,234'],
    ['usd', '$'],
    ['percent', '%'],
  ]);

  return (
    <div className="stage-pad" ref={root}>
      <div className="stage-head" data-reveal>
        <div>
          <span className="eyebrow">Step 1 · real data, resumable on any device</span>
          <h2>Connect a data source</h2>
          <p className="muted">
            Live public sources need no API key. Bring your own with any JSON API or a CSV file. The server keeps every source
            fresh and syncs the numbers to all your devices, so they still show up offline.
          </p>
        </div>
      </div>

      <div className="wizard" data-reveal>
        <ol className="wiz-steps">
          {['Source', 'Configure & preview', 'Finish'].map((l, i) => (
            <li key={l} className={i === step ? 'cur' : i < step ? 'done' : ''}>
              <span>{i < step ? <Check size={12} /> : i + 1}</span>
              {l}
            </li>
          ))}
        </ol>

        <div ref={body}>
          {step === 0 && (
            <div className="source-grid">
              {SOURCES.map((s) => (
                <button
                  key={s.id}
                  className={`source ${kind === s.id ? 'on' : ''}`}
                  disabled={!canEdit}
                  onPointerMove={(ev) => {
                    const r = ev.currentTarget.getBoundingClientRect();
                    ev.currentTarget.style.setProperty('--mx', `${ev.clientX - r.left}px`);
                    ev.currentTarget.style.setProperty('--my', `${ev.clientY - r.top}px`);
                  }}
                  onClick={() => {
                    if (kind !== s.id) {
                      e.set(w('params'), null);
                      e.set(w('label'), null);
                    }
                    e.set(w('kind'), s.id);
                    go(1);
                  }}
                >
                  <span className="src-icon">{s.icon}</span>
                  <strong>{s.label}</strong>
                  <span className="muted small">{s.hint}</span>
                </button>
              ))}
            </div>
          )}

          {step === 1 && kind && (
            <div className="wiz-split">
              <div className="wiz-body">
                {kind === 'crypto' && (
                  <>
                    {field('coin', 'Coin (CoinGecko id)', 'bitcoin', [
                      'bitcoin',
                      'ethereum',
                      'solana',
                      'dogecoin',
                      'cardano',
                      'ripple',
                      'polkadot',
                    ])}
                    {seg('days', 'History', [
                      ['30', '30 days'],
                      ['90', '90 days'],
                      ['365', '1 year'],
                    ])}
                  </>
                )}
                {kind === 'fx' && (
                  <>
                    <div className="field-row">
                      {field('base', 'From', 'USD', ['USD', 'EUR', 'GBP', 'JPY', 'INR', 'AUD', 'CAD', 'CHF', 'SGD'])}
                      {field('quote', 'To', 'INR', ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'SGD'])}
                    </div>
                    {seg('days', 'History', [
                      ['30', '30 days'],
                      ['90', '90 days'],
                      ['365', '1 year'],
                    ])}
                  </>
                )}
                {kind === 'npm' && (
                  <>
                    {field('pkg', 'Package', 'react', [
                      'react',
                      'vue',
                      'svelte',
                      'next',
                      'three',
                      'gsap',
                      'express',
                      'typescript',
                    ])}
                    {seg('days', 'History', [
                      ['30', '30 days'],
                      ['90', '90 days'],
                      ['365', '1 year'],
                    ])}
                  </>
                )}
                {kind === 'weather' && (
                  <>
                    {field('city', 'City', 'Mumbai', [
                      'Mumbai',
                      'Delhi',
                      'Bengaluru',
                      'London',
                      'New York',
                      'Tokyo',
                      'Singapore',
                    ])}
                    {seg('days', 'History', [
                      ['7', '7 days'],
                      ['30', '30 days'],
                      ['92', '3 months'],
                    ])}
                  </>
                )}
                {kind === 'wiki' && (
                  <>
                    {field('article', 'English Wikipedia article', 'Cricket')}
                    {seg('days', 'History', [
                      ['30', '30 days'],
                      ['90', '90 days'],
                      ['365', '1 year'],
                    ])}
                  </>
                )}
                {kind === 'rest' && (
                  <>
                    {field('url', 'Endpoint URL (public, returns JSON)', 'https://api.example.com/metrics')}
                    {field('path', 'Path to the list', 'data.items (blank = the whole response)')}
                    <div className="field-row">
                      {field('dateField', 'Date / label field', 'date')}
                      {field('valueField', 'Value field', 'value')}
                    </div>
                    {unitSeg}
                  </>
                )}
                {kind === 'csv' && (
                  <>
                    <label className="dropzone">
                      <Upload size={18} />
                      <span>
                        {csv ? (
                          <>
                            <strong>{csv.file}</strong> · {csv.rows.length} rows · choose another
                          </>
                        ) : (
                          <>
                            <strong>Choose a CSV file</strong> · parsed in your browser. Comma, semicolon or tab separated.
                          </>
                        )}
                      </span>
                      <input
                        type="file"
                        accept=".csv,text/csv,.tsv,text/plain"
                        onChange={(ev) => void onFile(ev.target.files?.[0])}
                        hidden
                      />
                    </label>
                    {csv && (
                      <>
                        <div className="field-row">
                          <label className="field">
                            <span>Date column</span>
                            <select value={params.dateCol} onChange={(ev) => setParam('dateCol', ev.target.value)}>
                              {csv.header.map((h) => (
                                <option key={h}>{h}</option>
                              ))}
                            </select>
                          </label>
                          <label className="field">
                            <span>Value column</span>
                            <select value={params.valueCol} onChange={(ev) => setParam('valueCol', ev.target.value)}>
                              {csv.header.map((h) => (
                                <option key={h}>{h}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        {seg('combine', 'Rows on the same date', [
                          ['sum', 'Sum'],
                          ['avg', 'Average'],
                          ['last', 'Last'],
                        ])}
                        {unitSeg}
                      </>
                    )}
                  </>
                )}
              </div>

              <div className="preview live-preview">
                <div className="pv-head">
                  <span className="muted small">Live preview</span>
                  {preview.state === 'loading' && <Loader size={14} className="spin" />}
                </div>
                {kind !== 'csv' && preview.state === 'error' && (
                  <div className="pv-msg err">
                    <CircleAlert size={15} /> {preview.error}
                  </div>
                )}
                {kind !== 'csv' && preview.state === 'offline' && (
                  <div className="pv-msg">
                    You’re offline. You can still connect it, and the data will load when you’re back online.
                  </div>
                )}
                {kind === 'csv' && !csv && <div className="pv-msg">Your file’s numbers will appear here.</div>}
                {pts.length >= 2 && (
                  <>
                    <div className="pv-value">
                      {fmt(pts[pts.length - 1].v)}
                      <span className="muted small">
                        {' '}
                        · {pts.length} points · latest {pts[pts.length - 1].t}
                      </span>
                    </div>
                    <Line data={pts.map((p) => p.v)} color="indigo" h={110} />
                    <div className="muted small">{kind === 'csv' ? `From ${csv?.file}` : `Source: ${preview.data?.origin}`}</div>
                  </>
                )}
              </div>

              <div className="wiz-foot full">
                <button className="btn ghost" onClick={() => go(0)}>
                  <ArrowLeft size={15} /> Back
                </button>
                <button className="btn primary" disabled={!ready} onClick={() => go(2)}>
                  Next <ArrowRight size={15} />
                </button>
              </div>
            </div>
          )}

          {step === 2 && kind && (
            <div className="wiz-body">
              <label className="field">
                <span>Name</span>
                <input
                  data-sync={w('label')}
                  value={label}
                  placeholder={suggested}
                  onChange={(ev) => e.set(w('label'), ev.target.value)}
                />
              </label>
              {kind !== 'csv' && (
                <div className="field">
                  <span>Server refreshes it every</span>
                  <div className="seg">
                    {(['15m', '1h', '6h', '1d'] as const).map((iv) => (
                      <button key={iv} className={interval === iv ? 'on' : ''} onClick={() => e.set(w('interval'), iv)}>
                        {iv}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <label className="check">
                <input type="checkbox" checked={addWidget} onChange={(ev) => e.set(w('addWidget'), ev.target.checked)} /> Add a
                widget for it
              </label>
              {addWidget && (
                <div className="field">
                  <span>Widget type</span>
                  <div className="seg">
                    {KINDS.map((k) => (
                      <button key={k.id} className={widgetKind === k.id ? 'on' : ''} onClick={() => e.set(w('widgetKind'), k.id)}>
                        {k.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="wiz-foot">
                <button className="btn ghost" onClick={() => go(1)}>
                  <ArrowLeft size={15} /> Back
                </button>
                <button className="btn primary" disabled={!canEdit} onClick={connect}>
                  <Check size={15} /> Connect
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      <ConnectedSources />
    </div>
  );
}

function ConnectedSources() {
  const e = useEngine();
  const list = connectedSources(e);
  const [busy, setBusy] = useState<string | null>(null);
  if (!list.length) return null;
  const used = (id: string) => widgets(e).filter((w) => w.source === id).length;
  const refresh = async (id: string) => {
    setBusy(id);
    await fetch(`/api/refresh?ws=${encodeURIComponent(e.me.ws)}&id=${encodeURIComponent(id)}`, { method: 'POST' }).catch(
      () => null,
    );
    setBusy(null);
  };
  return (
    <>
      <h3 className="section-title" data-reveal>
        Connected sources
      </h3>
      <ul className="sources" data-reveal>
        {list.map((c) => {
          const d = e.get<SourceData>(`data/${c.id}`);
          const n = c.kind === 'csv' ? (c.points?.length ?? 0) : (d?.points.length ?? 0);
          const by = e.reg(`doc/sources/${c.id}`);
          return (
            <li key={c.id}>
              <span className="src-icon sm">{icon(c.kind)}</span>
              <div className="grow">
                <strong>{c.label}</strong>
                <div className="muted small">
                  {c.kind === 'csv' ? `CSV · ${c.params.file}` : (d?.origin ?? c.kind)} · {n} points · added by{' '}
                  {by && by.device !== 'server' ? deviceName(e, by.device) : (c.createdBy ?? '—')} · used by {used(c.id)} widget
                  {used(c.id) === 1 ? '' : 's'}
                </div>
              </div>
              <span className={`src-status ${d?.error ? 'err' : n ? 'ok' : ''}`}>
                {c.kind === 'csv'
                  ? 'static file'
                  : d?.error
                    ? `refresh failed · ${d.error}`
                    : d?.fetchedAt
                      ? `updated ${timeAgo(d.fetchedAt)} · every ${c.interval}`
                      : 'fetching…'}
              </span>
              {c.kind !== 'csv' && (
                <button
                  className="icon-btn"
                  aria-label={`Refresh ${c.label}`}
                  title="Refresh now"
                  onClick={() => void refresh(c.id)}
                  disabled={busy === c.id || e.status !== 'online'}
                >
                  <RefreshCw size={14} className={busy === c.id ? 'spin' : ''} />
                </button>
              )}
              {e.canEdit() && (
                <button
                  className="icon-btn danger"
                  aria-label={`Remove ${c.label}`}
                  title="Remove source"
                  onClick={() => {
                    if (confirm(`Remove “${c.label}”? ${used(c.id)} widget(s) will fall back to sample data. You can undo this.`))
                      e.set(`doc/sources/${c.id}`, null);
                  }}
                >
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
