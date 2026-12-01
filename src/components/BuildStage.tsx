import { useEffect, useLayoutEffect, useRef } from 'react';
import { Calculator, Check, Lock, Plus, RotateCcw, Undo2, X } from 'lucide-react';
import { Flip, gsap, reducedMotion } from '../motion.ts';
import { useEngine } from '../sync/instance.ts';
import {
  COLORS,
  COLOR_LABELS,
  FIELDS,
  KINDS,
  METRICS,
  connectedSources,
  deviceName,
  draftDiff,
  draftOf,
  readWidget,
  seriesFor,
  widgets,
  type Field,
  type Kind,
  type Widget,
} from '../model/dash.ts';
import { CountUp, WidgetCard } from './Widgets.tsx';
import { FieldPeer, PeerChips } from './Extras.tsx';
import { peersOn } from '../features/presence.ts';
import { historyGroup } from '../sync/history.ts';
import { timeAgo } from '../handoff.ts';

function withDraft(e: ReturnType<typeof useEngine>, w: Widget): Widget {
  const out = { ...w } as Record<string, unknown>;
  for (const f of FIELDS) {
    const d = draftOf(e, w.id, f);
    if (d !== undefined) out[f] = f === 'span' ? Number(d) : f === 'target' ? (d === '' ? undefined : Number(d)) : d;
  }
  return out as unknown as Widget;
}

export function BuildStage() {
  const e = useEngine();
  const list = widgets(e);
  const selected = e.sess<string>('selected');
  const canEdit = e.canEdit();

  const move = (id: string, dir: -1 | 1) => {
    const i = list.findIndex((w) => w.id === id);
    const nb = list[i + dir];
    if (!nb) return;
    const next = list[i + 2 * dir];
    e.set(`w/${id}/order`, next ? (nb.order + next.order) / 2 : nb.order + dir * 10);
  };
  const remove = (id: string, el?: HTMLElement) => {
    const commit = () => {
      e.set(`w/${id}/exists`, false);
      if (selected === id) e.setSess('selected', null);
    };
    if (!el || reducedMotion) return commit();
    gsap.to(el, { scale: 0.7, opacity: 0, rotationX: -25, y: 30, duration: 0.4, ease: 'power3.in', onComplete: commit });
  };

  // FLIP: whenever the layout changes (add, delete, reorder, resize — local *or* remote),
  // every card glides from where it was to where it now is.
  const grid = useRef<HTMLDivElement>(null);
  const flipState = useRef<Flip.FlipState | null>(null);
  const layoutKey = list.map((w) => `${w.id}:${w.span}`).join('|') + `|${selected ? 'ed' : ''}`;
  const prevKey = useRef(layoutKey);
  useLayoutEffect(() => {
    const root = grid.current;
    if (!root) return;
    const targets = root.querySelectorAll('.widget');
    if (prevKey.current !== layoutKey && flipState.current && !reducedMotion) {
      Flip.from(flipState.current, {
        targets,
        duration: 0.75,
        ease: 'power3.inOut',
        stagger: 0.02,
        simple: true,
        onEnter: (els) =>
          gsap.fromTo(
            els,
            { opacity: 0, scale: 0.6, y: 40 },
            { opacity: 1, scale: 1, y: 0, duration: 0.8, ease: 'back.out(1.6)' },
          ),
      });
    }
    prevKey.current = layoutKey;
  });
  useEffect(() => {
    const capture = () => {
      if (grid.current) flipState.current = Flip.getState(grid.current.querySelectorAll('.widget'));
    };
    capture();
    window.addEventListener('scroll', capture, { passive: true });
    window.addEventListener('resize', capture);
    return () => {
      window.removeEventListener('scroll', capture);
      window.removeEventListener('resize', capture);
    };
  });

  // Staggered entrance when the stage first appears.
  useLayoutEffect(() => {
    if (!grid.current || reducedMotion) return;
    const tw = gsap.from(grid.current.querySelectorAll('.widget'), {
      opacity: 0,
      y: 50,
      rotationX: 18,
      transformPerspective: 900,
      duration: 1,
      stagger: 0.07,
      ease: 'power4.out',
      clearProps: 'transform,opacity',
    });
    return () => {
      tw.kill();
    };
  }, []);

  return (
    <div className={`build ${selected ? 'has-editor' : ''}`}>
      <section className="canvas-wrap">
        <div className="canvas-toolbar" data-reveal>
          <div>
            <span className="eyebrow">Workspace canvas</span>
            <h2>{e.get<string>('doc/title') ?? 'Dashboard'}</h2>
            <p className="muted">{list.length} widgets · click one to edit · every keystroke is captured as an operation</p>
          </div>
          {canEdit && (
            <button className="btn primary" onClick={() => e.setSess('modal', 'add')}>
              <Plus size={16} /> Add widget
            </button>
          )}
        </div>
        <div className="grid" ref={grid}>
          {list.map((w) => {
            const unsaved = draftDiff(e, w.id).length;
            const pending = e.keys(`w/${w.id}/`).some((k) => e.reg(k)?.pending);
            const titleReg = e.reg(`w/${w.id}/title`);
            const by = titleReg && titleReg.device !== 'server' ? deviceName(e, titleReg.device) : undefined;
            return (
              <WidgetCard
                key={w.id}
                w={withDraft(e, w)}
                selected={selected === w.id}
                unsaved={unsaved}
                pending={pending}
                editedBy={by}
                peers={<PeerChips peers={peersOn(w.id)} />}
                readOnly={!canEdit}
                onSelect={() => e.setSess('selected', w.id)}
                onMove={canEdit ? (d) => move(w.id, d) : undefined}
                onDelete={canEdit ? (el) => remove(w.id, el) : undefined}
              />
            );
          })}
        </div>
      </section>
      {selected && <Editor id={selected} />}
      {e.sess('modal') === 'add' && <AddWidgetModal />}
    </div>
  );
}

function useEditorEntrance(id: string) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const sheet = window.innerWidth <= 1100;
    if (sheet) {
      // keep the selected card visible above the bottom sheet
      const card = document.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(id)}"]`);
      const r = card?.getBoundingClientRect();
      if (card && r && (r.bottom > window.innerHeight * 0.4 || r.top < 120))
        window.scrollTo({ top: window.scrollY + r.top - 130, behavior: reducedMotion ? 'auto' : 'smooth' });
    }
    if (reducedMotion) return;
    const tl = gsap.timeline();
    tl.from(el, {
      x: sheet ? 0 : 60,
      y: sheet ? 120 : 0,
      opacity: 0,
      duration: 0.7,
      ease: 'expo.out',
      clearProps: 'transform,opacity',
    }).from(
      el.querySelectorAll('.field, .field-row, .whatif, .editor-foot'),
      { y: 16, opacity: 0, duration: 0.5, stagger: 0.045, clearProps: 'transform,opacity' },
      0.12,
    );
    return () => {
      tl.kill();
    };
  }, [id]);
  return ref;
}

function Editor({ id }: { id: string }) {
  const e = useEngine();
  const panel = useEditorEntrance(id);
  const get = (p: string) => e.get(p);
  const base = readWidget(get, id);
  const canEdit = e.canEdit();
  const diff = draftDiff(e, id);
  const close = () => e.setSess('selected', null);

  if (!base.exists) {
    const reg = e.reg(`w/${id}/exists`);
    return (
      <aside className="editor" ref={panel}>
        <div className="editor-head">
          <h2>Widget removed</h2>
          <button className="icon-btn" onClick={close} aria-label="Close editor">
            <X size={16} />
          </button>
        </div>
        <p className="muted">
          “{base.title}” was deleted by {reg ? deviceName(e, reg.device) : 'someone'}
          {reg?.pending ? ' (queued)' : ''}. Your unsaved edits for it are still kept.
        </p>
        {canEdit && (
          <button className="btn" onClick={() => e.set(`w/${id}/exists`, true)}>
            <Undo2 size={15} /> Restore widget
          </button>
        )}
      </aside>
    );
  }

  const val = (f: Field) => {
    const d = draftOf(e, id, f);
    return d !== undefined ? d : base[f];
  };
  const setDraft = (f: Field, v: unknown) => {
    const docV = base[f];
    e.set(e.up(`draft/${id}/${f}`), String(v ?? '') === String(docV ?? '') ? null : v);
  };
  const apply = () => {
    historyGroup(`changes to “${base.title}”`, () => {
      for (const f of diff) {
        const d = draftOf(e, id, f);
        const v = f === 'span' ? Number(d) : f === 'target' ? (d === '' ? null : Number(d)) : d;
        e.set(`w/${id}/${f}`, v);
      }
    });
    discard();
  };
  const discard = () => {
    for (const f of FIELDS) e.set(e.up(`draft/${id}/${f}`), null);
  };

  const metric = String(val('metric'));
  const source = String(val('source') ?? '');
  // what-if runs on the same numbers the widget shows (real source, or sample)
  const s = seriesFor((p) => e.get(p), {
    ...base,
    metric,
    source: source || undefined,
    kind: (val('kind') as Kind) ?? base.kind,
  });
  const def = { fmt: s.fmt, up: s.up };
  const last = s.values.at(-1) ?? 0;
  const growth = e.get<number>(e.up(`calc/${id}/growth`)) ?? 8;
  const months = e.get<number>(e.up(`calc/${id}/months`)) ?? 6;
  const projected = last * (1 + growth / 100) ** months;
  const target = Number(val('target') || 0);

  const titleReg = e.reg(`w/${id}/title`);
  const draftPath = (f: Field) => e.up(`draft/${id}/${f}`);

  return (
    <aside className="editor" data-anchor={`editor-${id}`} ref={panel}>
      <div className="editor-head">
        <div>
          <span className="eyebrow">Editing widget</span>
          <h2>{base.title}</h2>
        </div>
        <button className="icon-btn" onClick={close} aria-label="Close editor">
          <X size={16} />
        </button>
      </div>
      {titleReg && titleReg.device !== 'server' && (
        <p className="muted small">
          Last applied by {deviceName(e, titleReg.device)}
          {titleReg.pending ? ' · queued' : ''}
        </p>
      )}
      {!canEdit && (
        <div className="notice">
          <Lock size={14} /> You have view-only access. Edits can’t be applied.
        </div>
      )}

      <label className="field">
        <span>
          Title <FieldPeer widgetId={id} field="title" />
        </span>
        <input
          data-sync={draftPath('title')}
          value={String(val('title') ?? '')}
          onChange={(ev) => setDraft('title', ev.target.value)}
          disabled={!canEdit}
          className={draftOf(e, id, 'title') !== undefined ? 'dirty' : ''}
        />
      </label>

      <div className="field">
        <span>Visualization</span>
        <div className="seg">
          {KINDS.map((k) => (
            <button
              key={k.id}
              className={val('kind') === k.id ? 'on' : ''}
              onClick={() => setDraft('kind', k.id)}
              disabled={!canEdit}
            >
              {k.label}
            </button>
          ))}
        </div>
      </div>

      <label className="field">
        <span>Data</span>
        <DataPicker
          source={source}
          metric={metric}
          disabled={!canEdit}
          onPick={(src, m) => {
            setDraft('source', src);
            if (m) setDraft('metric', m);
          }}
        />
        {s.real && <span className="muted small">{s.origin ? `Live · ${s.origin}` : 'Live source'}</span>}
      </label>

      <div className="field-row">
        <div className="field">
          <span>Colour</span>
          <div className="swatches">
            {COLORS.map((c) => (
              <button
                key={c}
                className={`swatch ${val('color') === c ? 'on' : ''}`}
                style={{ background: `var(--c-${c})` }}
                aria-label={COLOR_LABELS[c] ?? c}
                title={COLOR_LABELS[c] ?? c}
                onClick={() => setDraft('color', c)}
                disabled={!canEdit}
              />
            ))}
          </div>
        </div>
        <div className="field">
          <span>Width</span>
          <div className="seg">
            {[1, 2, 4].map((s) => (
              <button
                key={s}
                className={Number(val('span')) === s ? 'on' : ''}
                onClick={() => setDraft('span', s)}
                disabled={!canEdit}
              >
                {s === 4 ? 'Full' : `${s}/4`}
              </button>
            ))}
          </div>
        </div>
      </div>

      <label className="field">
        <span>
          Target <FieldPeer widgetId={id} field="target" />
        </span>
        <input
          type="number"
          data-sync={draftPath('target')}
          value={String(val('target') ?? '')}
          placeholder="e.g. 250000"
          onChange={(ev) => setDraft('target', ev.target.value)}
          disabled={!canEdit}
        />
      </label>

      <div className="whatif">
        <div className="whatif-head">
          <Calculator size={14} /> What-if projection
          <span className="hint">scratch inputs follow you; result is recomputed</span>
        </div>
        <div className="field-row">
          <label className="field">
            <span>Growth / month: {growth}%</span>
            <input
              type="range"
              min={-20}
              max={40}
              value={growth}
              onChange={(ev) => e.set(e.up(`calc/${id}/growth`), Number(ev.target.value))}
            />
          </label>
          <label className="field">
            <span>Months</span>
            <input
              type="number"
              min={1}
              max={36}
              data-sync={e.up(`calc/${id}/months`)}
              value={months}
              onChange={(ev) => e.set(e.up(`calc/${id}/months`), Math.max(1, Math.min(36, Number(ev.target.value) || 1)))}
            />
          </label>
        </div>
        <div className="projection">
          <div>
            <span className="muted small">Now</span>
            <strong>
              <CountUp value={last} format={def.fmt} />
            </strong>
          </div>
          <div>
            <span className="muted small">In {months} mo</span>
            <strong className="grad-text">
              <CountUp value={projected} format={def.fmt} />
            </strong>
          </div>
          {target > 0 && (
            <div>
              <span className="muted small">vs target</span>
              <strong className={projected >= target === def.up ? 'good' : 'bad'}>
                {((projected / target) * 100).toFixed(0)}%
              </strong>
            </div>
          )}
        </div>
      </div>

      <div className="editor-foot">
        <span className="muted small">
          {diff.length
            ? `${diff.length} unsaved change${diff.length > 1 ? 's' : ''} · synced to your devices only`
            : 'No unsaved changes'}
        </span>
        <div className="row">
          <button className="btn ghost" onClick={discard} disabled={!diff.length}>
            <RotateCcw size={14} /> Discard
          </button>
          <button className="btn primary" onClick={apply} disabled={!diff.length || !canEdit}>
            <Check size={15} /> Apply
          </button>
        </div>
      </div>
    </aside>
  );
}

function AddWidgetModal() {
  const e = useEngine();
  const p = (k: string) => e.up(`addw/${k}`);
  const title = e.get<string>(p('title')) ?? '';
  const kind = e.get<string>(p('kind')) ?? 'kpi';
  const metric = e.get<string>(p('metric')) ?? 'revenue';
  const color = e.get<string>(p('color')) ?? 'indigo';
  const startedAt = e.reg(p('title'))?.hlc;
  // default to real data when any source is connected
  const sources = connectedSources(e);
  const picked = e.get<string>(p('source'));
  const source = picked ?? sources[0]?.id ?? '';
  const defaultTitle = (source && sources.find((x) => x.id === source)?.label) || METRICS[metric].label;

  const clear = () => ['title', 'kind', 'metric', 'color', 'source'].forEach((k) => e.set(p(k), null));
  const back = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (reducedMotion) return;
    const tl = gsap.timeline();
    tl.from(back.current, { opacity: 0, duration: 0.3 }).from(
      box.current,
      {
        y: 40,
        scale: 0.92,
        rotationX: 12,
        transformPerspective: 900,
        opacity: 0,
        duration: 0.6,
        ease: 'back.out(1.4)',
        clearProps: 'transform',
      },
      0.05,
    );
    return () => {
      tl.kill();
    };
  }, []);
  const close = () => {
    if (reducedMotion) return e.setSess('modal', null);
    gsap
      .timeline({ onComplete: () => e.setSess('modal', null) })
      .to(box.current, { y: 30, scale: 0.94, opacity: 0, duration: 0.25, ease: 'power2.in' })
      .to(back.current, { opacity: 0, duration: 0.2 }, 0.1);
  };
  const add = () => {
    const id = `w${Date.now().toString(36)}${Math.random().toString(36).slice(2, 4)}`;
    const maxOrder = Math.max(0, ...widgets(e).map((w) => w.order));
    historyGroup(`adding “${title.trim() || defaultTitle}”`, () => {
      e.set(`w/${id}/exists`, true);
      e.set(`w/${id}/title`, title.trim() || defaultTitle);
      e.set(`w/${id}/kind`, kind);
      e.set(`w/${id}/metric`, metric);
      if (source) e.set(`w/${id}/source`, source);
      e.set(`w/${id}/color`, color);
      e.set(`w/${id}/span`, kind === 'table' ? 4 : kind === 'kpi' ? 1 : 2);
      e.set(`w/${id}/order`, maxOrder + 10);
    });
    clear();
    close();
    e.setSess('selected', id);
  };

  return (
    <div className="backdrop" onClick={close} ref={back}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label="Add widget"
        onClick={(ev) => ev.stopPropagation()}
        ref={box}
      >
        <div className="editor-head">
          <div>
            <span className="eyebrow">Partially completed action</span>
            <h2>Add widget</h2>
          </div>
          <button className="icon-btn" onClick={close} aria-label="Close (keeps your draft)">
            <X size={16} />
          </button>
        </div>
        <p className="muted small">
          Close this, switch devices, or crash the tab: the half-filled form is kept and reopens where you left it.
          {startedAt ? ` Draft started ${timeAgo(parseInt(startedAt.split('.')[0], 36))}.` : ''}
        </p>
        <label className="field">
          <span>Title</span>
          <input
            data-sync={p('title')}
            autoFocus
            placeholder={defaultTitle}
            value={title}
            onChange={(ev) => e.set(p('title'), ev.target.value)}
          />
        </label>
        <div className="field">
          <span>Visualization</span>
          <div className="seg">
            {KINDS.map((k) => (
              <button key={k.id} className={kind === k.id ? 'on' : ''} onClick={() => e.set(p('kind'), k.id)}>
                {k.label}
              </button>
            ))}
          </div>
        </div>
        <div className="field-row">
          <label className="field">
            <span>Data</span>
            <DataPicker
              source={source}
              metric={metric}
              onPick={(src, m) => {
                e.set(p('source'), src);
                if (m) e.set(p('metric'), m);
              }}
            />
          </label>
          <div className="field">
            <span>Colour</span>
            <div className="swatches">
              {COLORS.map((c) => (
                <button
                  key={c}
                  className={`swatch ${color === c ? 'on' : ''}`}
                  style={{ background: `var(--c-${c})` }}
                  aria-label={COLOR_LABELS[c] ?? c}
                  title={COLOR_LABELS[c] ?? c}
                  onClick={() => e.set(p('color'), c)}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="editor-foot">
          <button
            className="btn ghost"
            onClick={() => {
              clear();
              close();
            }}
          >
            Discard
          </button>
          <button className="btn primary" onClick={add}>
            <Plus size={15} /> Add to dashboard
          </button>
        </div>
      </div>
    </div>
  );
}

/** One list: live sources first, then clearly-labelled sample metrics. */
function DataPicker({
  source,
  metric,
  disabled,
  onPick,
}: {
  source: string;
  metric: string;
  disabled?: boolean;
  onPick: (source: string, metric?: string) => void;
}) {
  const e = useEngine();
  const sources = connectedSources(e);
  const value = source ? `src:${source}` : `demo:${metric}`;
  return (
    <select
      value={value}
      disabled={disabled}
      onChange={(ev) => {
        const [k, v] = ev.target.value.split(':');
        if (k === 'src') onPick(v);
        else onPick('', v);
      }}
    >
      {sources.length > 0 && (
        <optgroup label="Live data sources">
          {sources.map((s) => (
            <option key={s.id} value={`src:${s.id}`}>
              {s.label}
            </option>
          ))}
        </optgroup>
      )}
      {source && !sources.some((s) => s.id === source) && <option value={`src:${source}`}>Removed source</option>}
      <optgroup label="Sample data (not real)">
        {Object.entries(METRICS).map(([k, m]) => (
          <option key={k} value={`demo:${k}`}>
            {m.label} (sample)
          </option>
        ))}
      </optgroup>
    </select>
  );
}
