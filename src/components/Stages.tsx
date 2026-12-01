import { Check, CircleAlert, Rocket } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { gsap, reducedMotion, useReveal } from '../motion.ts';
import { useEngine } from '../sync/instance.ts';
import { STAGES, openConflicts, stageDone, unfinishedWork, widgets, type StageId } from '../model/dash.ts';
import { WidgetCard } from './Widgets.tsx';
import { timeAgo } from '../handoff.ts';

export function Stepper() {
  const e = useEngine();
  const cur = e.sess<StageId>('stage') ?? 'connect';
  const nav = useRef<HTMLElement>(null);
  const ind = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  const [, setVw] = useState(0);
  useEffect(() => {
    const on = () => setVw(window.innerWidth);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  // A pill slides under the active step.
  useLayoutEffect(() => {
    const btn = nav.current?.querySelector<HTMLElement>('.step.cur');
    if (!btn || !ind.current) return;
    const to = { x: btn.offsetLeft, width: btn.offsetWidth };
    if (first.current || reducedMotion) gsap.set(ind.current, to);
    else gsap.to(ind.current, { ...to, duration: 0.7, ease: 'elastic.out(1, 0.75)' });
    first.current = false;
  });
  return (
    <div className="stepper-wrap">
      <nav className="stepper" aria-label="Workflow" ref={nav}>
        <div className="step-indicator" ref={ind} />
        {STAGES.map((s, i) => {
          const done = stageDone(e, s.id);
          return (
            <button
              key={s.id}
              className={`step ${cur === s.id ? 'cur' : ''} ${done ? 'done' : ''}`}
              onClick={() => e.setSess('stage', s.id)}
            >
              <span className="step-n">{done ? <Check size={13} /> : i + 1}</span>
              <span className="step-label">{s.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export function PublishStage() {
  const e = useEngine();
  const list = widgets(e);
  const work = unfinishedWork(e);
  const conflicts = openConflicts(e);
  const pub = e.get<{ version: number; at: number; by: string }>('doc/published');
  const canEdit = e.canEdit();
  const checks = [
    { ok: !!e.get('doc/source'), label: 'Data source connected', fix: () => e.setSess('stage', 'connect') },
    { ok: list.length > 0, label: `${list.length} widgets on the canvas`, fix: () => e.setSess('stage', 'build') },
    {
      ok: work.drafts.length === 0,
      label: work.drafts.length ? `${work.drafts.length} widget(s) have unsaved drafts` : 'No unsaved drafts',
      fix: () => {
        e.setSess('stage', 'build');
        e.setSess('selected', work.drafts[0]);
      },
    },
    {
      ok: conflicts.length === 0,
      label: conflicts.length ? `${conflicts.length} conflict(s) need a decision` : 'No open conflicts',
      fix: () => e.setSess('panel', 'conflicts'),
    },
  ];
  const ready = checks.every((c) => c.ok) && canEdit;
  const btn = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  useReveal(root);
  const publish = () => {
    e.set('doc/published', { version: (pub?.version ?? 0) + 1, at: Date.now(), by: e.me.name, seq: e.lastSeq });
    if (btn.current && !reducedMotion) {
      gsap.fromTo(btn.current, { scale: 0.9 }, { scale: 1, duration: 0.9, ease: 'elastic.out(1, 0.35)' });
      confetti(btn.current);
    }
  };

  return (
    <div className="stage-pad" ref={root}>
      <div className="stage-head" data-reveal>
        <div>
          <span className="eyebrow">Final step</span>
          <h2>Review & publish</h2>
          <p className="muted">Publishing is blocked until every device’s work has been merged and reviewed.</p>
        </div>
        {pub && (
          <div className="source-chip">
            <Rocket size={14} /> v{pub.version} published by {pub.by} · {timeAgo(pub.at)}
          </div>
        )}
      </div>
      <div className="publish" data-reveal>
        <ul className="checklist">
          {checks.map((c) => (
            <li key={c.label} className={c.ok ? 'ok' : 'bad'}>
              {c.ok ? <Check size={15} /> : <CircleAlert size={15} />}
              <span>{c.label}</span>
              {!c.ok && (
                <button className="btn ghost sm" onClick={c.fix}>
                  Fix
                </button>
              )}
            </li>
          ))}
        </ul>
        <button className="btn primary lg" disabled={!ready} onClick={publish} ref={btn}>
          <Rocket size={16} /> Publish v{(pub?.version ?? 0) + 1}
        </button>
      </div>
      <h3 className="section-title" data-reveal>
        Preview
      </h3>
      <div className="grid" data-reveal>
        {list.map((w) => (
          <WidgetCard key={w.id} w={w} readOnly />
        ))}
      </div>
    </div>
  );
}

/** A burst of glowing particles from an element (GSAP physics-free confetti). */
function confetti(from: HTMLElement) {
  const r = from.getBoundingClientRect();
  const colors = ['#c8f169', '#ff8a3d', '#4fd1b5', '#e3c27a', '#eeebe5'];
  for (let i = 0; i < 46; i++) {
    const d = document.createElement('i');
    const size = 4 + Math.random() * 6;
    Object.assign(d.style, {
      position: 'fixed',
      left: `${r.left + r.width / 2}px`,
      top: `${r.top + r.height / 2}px`,
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: Math.random() > 0.5 ? '99px' : '2px',
      background: colors[i % colors.length],
      boxShadow: `0 0 10px ${colors[i % colors.length]}`,
      zIndex: '90',
      pointerEvents: 'none',
    });
    document.body.appendChild(d);
    const a = Math.random() * Math.PI * 2;
    const v = 120 + Math.random() * 240;
    gsap
      .timeline({ onComplete: () => d.remove() })
      .to(d, { x: Math.cos(a) * v, y: Math.sin(a) * v - 80, rotation: Math.random() * 720, duration: 0.9, ease: 'expo.out' })
      .to(d, { y: '+=160', opacity: 0, duration: 0.9, ease: 'power2.in' }, 0.5);
  }
}
