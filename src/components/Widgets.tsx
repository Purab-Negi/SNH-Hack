import { useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CloudUpload,
  Loader,
  PencilLine,
  Trash2,
} from 'lucide-react';
import { METRICS, REGIONS, series, seriesFor, type Series, type Widget } from '../model/dash.ts';
import { gsap, reducedMotion } from '../motion.ts';
import { engine } from '../sync/instance.ts';
import { timeAgo } from '../handoff.ts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** Number that rolls to its new value whenever it changes. */
export function CountUp({ value, format, className }: { value: number; format: (n: number) => string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const cur = useRef({ v: 0 });
  const fmt = useRef(format);
  fmt.current = format;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const o = cur.current;
    el.textContent = fmt.current(o.v);
    const tw = gsap.to(o, {
      v: value,
      duration: 1.4,
      ease: 'expo.out',
      onUpdate: () => {
        el.textContent = fmt.current(o.v);
      },
    });
    return () => {
      tw.kill();
    };
  }, [value]);
  return <span ref={ref} className={className} />;
}

function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    setW(ref.current.clientWidth);
    const ro = new ResizeObserver(([e]) => setW(Math.round(e.contentRect.width)));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w];
}

export function Line({ data, color, h = 72 }: { data: number[]; color: string; h?: number }) {
  const id = useId().replace(/:/g, '');
  const [wrap, w] = useWidth();
  const line = useRef<SVGPathElement>(null);
  const area = useRef<SVGPathElement>(null);
  const dot = useRef<SVGGElement>(null);
  const key = data.map((d) => d.toFixed(0)).join(',') + color;
  const max = Math.max(...data);
  const min = Math.min(...data);
  const pad = 6;
  const pts = data.map((v, i) => [
    pad + (i / (data.length - 1)) * (w - pad * 2),
    pad + (1 - (v - min) / (max - min || 1)) * (h - pad * 2),
  ]);
  // smooth curve (Catmull-Rom → cubic bezier)
  let d = '';
  pts.forEach(([x, y], i) => {
    if (!i) return void (d = `M${x},${y}`);
    const [x0, y0] = pts[i - 2] ?? pts[i - 1];
    const [x1, y1] = pts[i - 1];
    const [x3, y3] = pts[i + 1] ?? [x, y];
    d += ` C${x1 + (x - x0) / 6},${y1 + (y - y0) / 6} ${x - (x3 - x1) / 6},${y - (y3 - y1) / 6} ${x},${y}`;
  });
  const last = pts[pts.length - 1] ?? [0, 0];

  useLayoutEffect(() => {
    if (!w || !line.current) return;
    const len = line.current.getTotalLength();
    const tl = gsap.timeline();
    tl.fromTo(
      line.current,
      { strokeDasharray: len, strokeDashoffset: len },
      { strokeDashoffset: 0, duration: 1.5, ease: 'power2.inOut' },
    )
      .fromTo(area.current, { opacity: 0 }, { opacity: 1, duration: 0.8 }, 0.5)
      .fromTo(dot.current, { scale: 0, transformOrigin: 'center' }, { scale: 1, duration: 0.6, ease: 'back.out(3)' }, 1.3);
    return () => {
      tl.kill();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, w > 0]);

  return (
    <div className="chart-wrap" ref={wrap} style={{ height: h }}>
      {w > 0 && (
        <svg viewBox={`0 0 ${w} ${h}`} className="chart" role="img" aria-label="trend">
          <defs>
            <linearGradient id={`a${id}`} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor={`var(--c-${color})`} stopOpacity="0.35" />
              <stop offset="100%" stopColor={`var(--c-${color})`} stopOpacity="0" />
            </linearGradient>
            <linearGradient id={`s${id}`} x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor={`var(--c-${color})`} stopOpacity="0.25" />
              <stop offset="100%" stopColor={`var(--c-${color})`} stopOpacity="1" />
            </linearGradient>
          </defs>
          <path ref={area} d={`${d} L${last[0]},${h} L${pad},${h} Z`} fill={`url(#a${id})`} />
          <path ref={line} d={d} fill="none" stroke={`url(#s${id})`} strokeWidth="2.4" strokeLinecap="round" />
          <g ref={dot} className="end-dot">
            <circle cx={last[0]} cy={last[1]} r="6" fill={`var(--c-${color})`} opacity="0.25" />
            <circle cx={last[0]} cy={last[1]} r="3.2" fill="white" />
          </g>
        </svg>
      )}
    </div>
  );
}

/** "2026-11-28" → "28", other labels → first character. */
const tick = (t: string, i: number) =>
  /^\d{4}-\d{2}-\d{2}$/.test(t) ? String(Number(t.slice(8))) : (MONTHS[i]?.[0] ?? t.slice(0, 2));
const niceDate = (t: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(t) ? new Date(`${t}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : t;

function Bars({ data, labels, color, fmt }: { data: number[]; labels: string[]; color: string; fmt: (n: number) => string }) {
  const ref = useRef<HTMLDivElement>(null);
  const max = Math.max(...data);
  const min = Math.min(...data);
  const key = data.map((d) => d.toFixed(2)).join(',');
  useLayoutEffect(() => {
    if (!ref.current) return;
    const tw = gsap.fromTo(
      ref.current.querySelectorAll('.bar'),
      { scaleY: 0 },
      { scaleY: 1, duration: 0.9, stagger: 0.04, ease: 'expo.out' },
    );
    return () => {
      tw.kill();
    };
  }, [key, color]);
  return (
    <div className="bars" ref={ref}>
      {data.map((v, i) => (
        <div key={i} className="bar-col" title={`${niceDate(labels[i] ?? '')}: ${fmt(v)}`}>
          <div className="bar-track">
            <div className="bar" style={{ height: `${14 + ((v - min) / (max - min || 1)) * 86}%` }} />
          </div>
          <span>{tick(labels[i] ?? '', i)}</span>
        </div>
      ))}
    </div>
  );
}

/** Real sources: the most recent readings with a bar relative to the period's range. */
function RecentTable({ s, color }: { s: Series; color: string }) {
  const ref = useRef<HTMLTableElement>(null);
  const rows = s.values.map((v, i) => ({ v, t: s.labels[i] })).reverse();
  const max = Math.max(...s.values);
  const min = Math.min(...s.values);
  const valuesKey = s.values.join(',');
  useLayoutEffect(() => {
    if (!ref.current) return;
    const tw = gsap.fromTo(
      ref.current.querySelectorAll('.share-bar > div'),
      { scaleX: 0 },
      { scaleX: 1, duration: 1.1, stagger: 0.07, ease: 'expo.out' },
    );
    return () => {
      tw.kill();
    };
  }, [valuesKey, color]);
  return (
    <table className="mini-table" ref={ref}>
      <tbody>
        {rows.map((r, i) => (
          <tr key={r.t + i}>
            <td>{niceDate(r.t)}</td>
            <td className="share">
              <div className="share-bar">
                <div style={{ width: `${12 + ((r.v - min) / (max - min || 1)) * 88}%`, background: `var(--c-${color})` }} />
              </div>
            </td>
            <td className="num">{s.fmt(r.v)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Table({ metric, color }: { metric: string; color: string }) {
  const ref = useRef<HTMLTableElement>(null);
  const def = METRICS[metric] ?? METRICS.revenue;
  const s = series(metric + 'regions', REGIONS.length);
  const total = s.reduce((a, b) => a + b, 0);
  useLayoutEffect(() => {
    if (!ref.current) return;
    const tw = gsap.fromTo(
      ref.current.querySelectorAll('.share-bar > div'),
      { scaleX: 0 },
      { scaleX: 1, duration: 1.1, stagger: 0.07, ease: 'expo.out' },
    );
    return () => {
      tw.kill();
    };
  }, [metric, color]);
  return (
    <table className="mini-table" ref={ref}>
      <tbody>
        {REGIONS.map((r, i) => (
          <tr key={r}>
            <td>{r}</td>
            <td className="share">
              <div className="share-bar">
                <div style={{ width: `${(s[i] / total) * 100}%`, background: `var(--c-${color})` }} />
              </div>
            </td>
            <td className="num">
              <CountUp value={(def.base * s[i]) / total} format={def.fmt} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

type Get = (path: string) => unknown;

export function WidgetBody({ w, flags, get = (p) => engine.get(p) }: { w: Widget; flags?: React.ReactNode; get?: Get }) {
  const s = seriesFor(get, w);
  if (!s.values.length) {
    return (
      <>
        <div className="w-value-row">
          <span className="w-value muted">—</span>
          {flags}
        </div>
        <div className={`w-empty ${s.error ? 'err' : ''}`}>
          {s.error ? (
            <>
              <CircleAlert size={14} /> {s.error}
            </>
          ) : (
            <>
              <Loader size={14} className="spin" /> Fetching live data…
            </>
          )}
        </div>
        <SourceLine s={s} />
      </>
    );
  }
  const data = s.values;
  const last = data[data.length - 1];
  const prev = data[data.length - 2] ?? last;
  const delta = prev ? ((last - prev) / Math.abs(prev)) * 100 : 0;
  const good = delta >= 0 === s.up;
  return (
    <>
      <div className="w-value-row">
        <CountUp className="w-value" value={last} format={s.fmt} />
        <div
          className={`delta ${good ? 'good' : 'bad'}`}
          title={s.real ? `vs ${niceDate(s.labels[s.labels.length - 2] ?? '')}` : undefined}
        >
          {delta >= 0 ? <ArrowUp size={12} /> : <ArrowDown size={12} />}
          {Math.abs(delta).toFixed(1)}%
        </div>
        {flags}
      </div>
      {w.kind === 'kpi' && <Line data={data.slice(-7)} color={w.color} h={56} />}
      {w.kind === 'line' && <Line data={data} color={w.color} h={w.span >= 4 ? 140 : 96} />}
      {w.kind === 'bar' && <Bars data={data.slice(-12)} labels={s.labels.slice(-12)} color={w.color} fmt={s.fmt} />}
      {w.kind === 'table' &&
        (s.real ? (
          <RecentTable s={{ ...s, values: data.slice(-6), labels: s.labels.slice(-6) }} color={w.color} />
        ) : (
          <Table metric={w.metric} color={w.color} />
        ))}
      {w.target != null && w.target !== 0 && (
        <div className="target">
          Target {s.fmt(Number(w.target))} · {((last / Number(w.target)) * 100).toFixed(0)}%
        </div>
      )}
      <SourceLine s={s} />
    </>
  );
}

/** Where the numbers come from, and how fresh they are. Sample data is labelled as such. */
function SourceLine({ s }: { s: Series }) {
  if (!s.real) return <div className="w-src sample">Sample data · connect a source to make it real</div>;
  return (
    <div className={`w-src ${s.error ? 'stale' : 'live'}`} title={s.error ? `Last refresh failed: ${s.error}` : undefined}>
      <i />
      {s.origin ?? 'Live source'}
      {s.fetchedAt ? ` · updated ${timeAgo(s.fetchedAt)}` : ''}
      {s.error && s.values.length ? ' · refresh failed, showing last data' : ''}
    </div>
  );
}

interface CardProps {
  w: Widget;
  selected?: boolean;
  unsaved?: number;
  pending?: boolean;
  editedBy?: string;
  peers?: React.ReactNode;
  /** read state from somewhere other than the live engine (time travel) */
  get?: Get;
  readOnly?: boolean;
  onSelect?: () => void;
  onMove?: (dir: -1 | 1) => void;
  onDelete?: (el: HTMLElement) => void;
}

/** 3D tilt toward the pointer + a spotlight that follows it. */
function useTilt(enabled: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const qx = useRef<((v: number) => void) | null>(null);
  const qy = useRef<((v: number) => void) | null>(null);
  useEffect(() => {
    if (!ref.current || !enabled || reducedMotion) return;
    gsap.set(ref.current, { transformPerspective: 900 });
    qx.current = gsap.quickTo(ref.current, 'rotationY', { duration: 0.6, ease: 'power3.out' });
    qy.current = gsap.quickTo(ref.current, 'rotationX', { duration: 0.6, ease: 'power3.out' });
  }, [enabled]);
  const onPointerMove = (e: RPointerEvent<HTMLDivElement>) => {
    const el = ref.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const px = (e.clientX - r.left) / r.width;
    const py = (e.clientY - r.top) / r.height;
    el.style.setProperty('--mx', `${px * 100}%`);
    el.style.setProperty('--my', `${py * 100}%`);
    const k = Math.min(1, 300 / r.width);
    qx.current?.((px - 0.5) * 10 * k);
    qy.current?.((0.5 - py) * 10 * k);
  };
  const onPointerLeave = () => {
    qx.current?.(0);
    qy.current?.(0);
  };
  return { ref, onPointerMove, onPointerLeave };
}

export function WidgetCard({
  w,
  selected,
  unsaved,
  pending,
  editedBy,
  peers,
  get,
  readOnly,
  onSelect,
  onMove,
  onDelete,
}: CardProps) {
  const tilt = useTilt(!readOnly);
  return (
    <article className={`widget span-${w.span}`} data-anchor={w.id} data-flip-id={w.id}>
      <div
        ref={tilt.ref}
        className={`w-card ${selected ? 'selected' : ''} ${readOnly ? 'ro' : ''}`}
        onClick={onSelect}
        onPointerMove={readOnly ? undefined : tilt.onPointerMove}
        onPointerLeave={readOnly ? undefined : tilt.onPointerLeave}
        style={{ ['--wc' as string]: `var(--c-${w.color})` }}
      >
        <header className="w-head">
          <span className="w-dot" />
          <h3 title={w.title}>
            {onSelect ? (
              // The keyboard target is a real button (the card itself holds other buttons, so it can't be one).
              <button
                className="w-open"
                aria-pressed={!!selected}
                onClick={(ev) => {
                  ev.stopPropagation();
                  onSelect();
                }}
              >
                {w.title}
              </button>
            ) : (
              w.title
            )}
          </h3>
          {peers}
          {!readOnly && onMove && (
            <div className="w-actions" onClick={(e) => e.stopPropagation()}>
              <button className="icon-btn sm" aria-label={`Move “${w.title}” earlier`} onClick={() => onMove(-1)}>
                <ChevronLeft size={14} />
              </button>
              <button className="icon-btn sm" aria-label={`Move “${w.title}” later`} onClick={() => onMove(1)}>
                <ChevronRight size={14} />
              </button>
              {onDelete && (
                <button
                  className="icon-btn sm danger"
                  aria-label={`Delete “${w.title}”`}
                  onClick={(e) => onDelete((e.currentTarget as HTMLElement).closest('.widget') as HTMLElement)}
                >
                  <Trash2 size={13} />
                </button>
              )}
            </div>
          )}
        </header>
        <WidgetBody
          w={w}
          get={get}
          flags={
            <div className="w-flags">
              {unsaved ? (
                <span className="flag draft" title="Unsaved draft that follows you to every device">
                  <PencilLine size={11} /> {unsaved} unsaved
                </span>
              ) : null}
              {pending && (
                <span className="flag pending" title="Queued in the outbox, not yet confirmed by the server">
                  <CloudUpload size={11} /> queued
                </span>
              )}
              {editedBy && !unsaved && !pending && <span className="flag by">{editedBy}</span>}
            </div>
          }
        />
      </div>
    </article>
  );
}
