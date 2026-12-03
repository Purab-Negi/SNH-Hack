import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  Cloud,
  CloudOff,
  Compass,
  FlaskConical,
  GitMerge,
  Laptop,
  Layers,
  Loader,
  Lock,
  Link2,
  MoreHorizontal,
  Orbit,
  Redo2,
  Smartphone,
  Tablet,
  Undo2,
  Users,
  Wifi,
  WifiOff,
  X,
  Zap,
} from 'lucide-react';
import { engine, useEngine } from './sync/instance.ts';
import { PublishStage, Stepper } from './components/Stages.tsx';
import { ConnectStage } from './components/ConnectStage.tsx';
import { BuildStage } from './components/BuildStage.tsx';
import { AccessPanel, ConflictCenter, Inspector } from './components/Panels.tsx';
import { KIND_ICON } from './components/kindIcon.ts';
import {
  adopt,
  applySession,
  handoffCandidate,
  installCapture,
  openDevice,
  restoreView,
  timeAgo,
  type Candidate,
} from './handoff.ts';
import { labelForPath, openConflicts, unfinishedWork, type StageId } from './model/dash.ts';
import type { Conflict } from '../shared/protocol.ts';
import { gsap, reducedMotion } from './motion.ts';
import { SyncBackdrop } from './three/SyncBackdrop.tsx';
import { syncScene } from './three/sceneHandle.ts';
import { installHistory, peekRedo, peekUndo, redo, undo } from './sync/history.ts';
import { AwayDigest, NoAccessScreen, RevokedScreen } from './components/Extras.tsx';
import { SignIn } from './components/SignIn.tsx';
import { Menu } from './components/Menu.tsx';
import { Tour } from './components/Tour.tsx';
import { tourWanted } from './features/tour.ts';
import { consumeSharedView, describeView, shareLink } from './features/shareView.ts';
import type { ServerOp } from '../shared/protocol.ts';

interface Toast {
  id: number;
  tone: 'info' | 'ok' | 'warn' | 'err';
  text: string;
  ms: number;
  action?: { label: string; run: () => void };
}

let toastSeq = 0;

/** Cinematic "your state just arrived" sweep, plus a stream of comets in the 3D scene. */
function playTeleport(fromDevice: string, fromName: string): void {
  syncScene.current?.handoff(fromDevice, engine.me.device);
  if (reducedMotion) return;
  const root = document.createElement('div');
  root.className = 'teleport';
  const chars = [...`Resumed from ${fromName}`]
    .map((c) => `<span class="tp-char">${c === ' ' ? '&nbsp;' : c.replace(/[<>&]/g, '')}</span>`)
    .join('');
  root.innerHTML = `<div class="beam"></div><div class="tp-text"><span class="grad-text">${chars}</span><small>Stage, selection, drafts, dialog and caret reconstructed</small></div>`;
  document.body.appendChild(root);
  const tl = gsap.timeline({ onComplete: () => root.remove() });
  tl.to(root.querySelector('.beam'), { left: '130vw', duration: 1.1, ease: 'power2.inOut' })
    .from(
      root.querySelectorAll('.tp-char'),
      { y: 40, opacity: 0, rotationX: -90, stagger: 0.022, duration: 0.6, ease: 'back.out(2)' },
      0.15,
    )
    .from(root.querySelector('small'), { opacity: 0, y: 10, duration: 0.5 }, 0.6)
    .to(
      root.querySelector('.tp-text'),
      { opacity: 0, y: -20, scale: 1.04, filter: 'blur(6px)', duration: 0.6, ease: 'power2.in' },
      1.9,
    );
}

export function App() {
  const e = useEngine();
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [handoff, setHandoff] = useState<Candidate | null>(null);
  const [restoreTick, setRestoreTick] = useState(0);
  const [map, setMap] = useState(false);
  const [bootDone, setBootDone] = useState(false);
  const [away, setAway] = useState<{ ops: ServerOp[]; since: number } | null>(() =>
    engine.awayReported && engine.awayOps.length ? { ops: engine.awayOps, since: engine.lastVisitAt } : null,
  );
  const [revokedBy, setRevokedBy] = useState<string | null>(engine.revoked);
  const [denied, setDenied] = useState(engine.denied);
  const [tour, setTour] = useState(tourWanted);
  const booted = useRef(false);
  const ui = useRef<HTMLDivElement>(null);
  const bootEl = useRef<HTMLDivElement>(null);
  const banner = useRef<HTMLDivElement>(null);

  const toast = useCallback((t: Omit<Toast, 'id' | 'ms'>, ms = 7000) => {
    const id = ++toastSeq;
    setToasts((xs) => [...xs.slice(-2), { ...t, id, ms }]); // at most 3 on screen
    setTimeout(() => setToasts((xs) => xs.filter((x) => x.id !== id)), ms);
  }, []);
  const dismissToast = (id: number) => setToasts((xs) => xs.filter((x) => x.id !== id));

  // Boot: reconstruct where you were, on this device or the one you used last.
  useEffect(() => {
    installCapture();
    const uninstall = installHistory();
    const unready = engine.whenReady(() => {
      if (booted.current) return;
      booted.current = true;
      introTimeline(bootEl.current, ui.current, () => setBootDone(true));
      // Animation frames pause in background tabs; never let the overlay outlive the boot.
      setTimeout(() => setBootDone(true), 2500);
      const decide = () => {
        const shared = consumeSharedView();
        const c = shared ? null : handoffCandidate();
        if (shared) {
          toast({ tone: 'ok', text: `Opened the view ${shared.from} shared: ${describeView(shared)}` }, 6000);
        } else if (c) {
          const prev = adopt(c.device);
          setTimeout(() => playTeleport(c.device, c.name), 900);
          // The brief's scenario: the other device lost its connection. Say plainly what can't be here yet.
          setTimeout(() => {
            if (engine.status === 'online' && !engine.isOnline(c.device))
              toast(
                {
                  tone: 'warn',
                  text: `${c.name} is offline, so anything it changed after losing its connection isn't here yet. It will appear the moment ${c.name} reconnects.`,
                },
                12000,
              );
          }, 2500);
          toast(
            {
              tone: 'ok',
              text: `Resumed from ${c.name} (${timeAgo(c.at)}): ${c.summary}`,
              action: {
                label: 'Stay here instead',
                run: () => {
                  applySession(prev);
                  setRestoreTick((t) => t + 1);
                },
              },
            },
            10000,
          );
        } else if (engine.sess('stage')) {
          toast({ tone: 'info', text: 'Restored your session exactly where you left it.' }, 4000);
        }
        setTimeout(() => setRestoreTick((t) => t + 1), 700);
      };
      if (engine.caughtUp || !engine.netEnabled) decide();
      else {
        // Booted from local state before the server answered (slow network, or a server waking
        // up). A brand-new device has nothing local yet, so wait until it has caught up before
        // deciding what to resume, or it would never find the session it should pick up.
        let acted = false;
        const onAct = () => (acted = true);
        window.addEventListener('pointerdown', onAct, { once: true, capture: true });
        window.addEventListener('keydown', onAct, { once: true, capture: true });
        const stop = engine.onEvent((ev) => {
          if (ev.type !== 'synced') return;
          stop();
          // Someone who has already started working here gets an offer instead of being moved.
          if (acted) setHandoff(handoffCandidate());
          else decide();
        });
      }
    });
    return () => {
      uninstall();
      unready();
    };
  }, [toast]);

  // Undo / redo: buttons + ⌘Z / ⇧⌘Z (native text undo still works inside inputs).
  const doUndo = useCallback(
    (force = false) => {
      const r = undo(force);
      if (r.drift && r.entry)
        toast({
          tone: 'warn',
          text: `${r.entry.label} was changed by ${r.drift[0].by} since. Undo anyway?`,
          action: { label: 'Undo anyway', run: () => doUndoRef.current(true) },
        });
      else if (r.entry)
        toast(
          {
            tone: 'info',
            text: `Undid ${r.entry.label}${r.entry.device !== engine.me.device ? ` (made on ${r.entry.deviceName})` : ''}`,
            action: { label: 'Redo', run: () => redo(true) },
          },
          4000,
        );
    },
    [toast],
  );
  const doUndoRef = useRef(doUndo);
  doUndoRef.current = doUndo;
  const doRedo = useCallback(() => {
    const r = redo();
    if (r.drift && r.entry)
      toast({
        tone: 'warn',
        text: `${r.entry.label} changed since. Redo anyway?`,
        action: { label: 'Redo anyway', run: () => redo(true) },
      });
  }, [toast]);
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (!(ev.metaKey || ev.ctrlKey)) return;
      const t = document.activeElement;
      if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement) return;
      const k = ev.key.toLowerCase();
      if (k === 'z' && !ev.shiftKey) {
        ev.preventDefault();
        doUndo();
      } else if ((k === 'z' && ev.shiftKey) || k === 'y') {
        ev.preventDefault();
        doRedo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [doUndo, doRedo]);

  // Coming back to this device? Offer to continue from the newer one.
  useEffect(() => {
    const check = () => {
      if (document.visibilityState === 'visible' && booted.current) setHandoff(handoffCandidate());
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);

  const handoffDevice = handoff?.device;
  useLayoutEffect(() => {
    if (!handoffDevice || !banner.current || reducedMotion) return;
    gsap.from(banner.current, {
      y: -30,
      opacity: 0,
      scale: 0.97,
      duration: 0.7,
      ease: 'back.out(1.6)',
      clearProps: 'transform,opacity',
    });
  }, [handoffDevice]);

  useEffect(() => {
    if (!restoreTick) return;
    const r = requestAnimationFrame(() => requestAnimationFrame(() => restoreView()));
    return () => cancelAnimationFrame(r);
  }, [restoreTick]);

  // Sync map mode: the UI recedes, the constellation takes the stage.
  useEffect(() => {
    if (!ui.current) return;
    gsap.to(ui.current, {
      opacity: map ? 0 : 1,
      scale: map ? 0.94 : 1,
      filter: map ? 'blur(10px)' : 'blur(0px)',
      duration: 0.9,
      ease: 'expo.inOut',
      pointerEvents: map ? 'none' : 'auto',
      clearProps: map ? '' : 'filter,transform',
    });
    if (!map) return;
    const esc = (ev: KeyboardEvent) => ev.key === 'Escape' && setMap(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [map]);

  // Esc closes the topmost layer: dialog, then side panel, then the widget editor.
  useEffect(() => {
    const onEsc = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape' || map) return;
      if (engine.sess('modal')) engine.setSess('modal', null);
      else if (engine.sess('panel')) engine.setSess('panel', null);
      else if (engine.sess('selected')) engine.setSess('selected', null);
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [map]);

  // Engine events → toasts.
  useEffect(
    () =>
      engine.onEvent((ev) => {
        if (ev.type === 'conflict') {
          const c: Conflict = ev.conflict;
          const label = labelForPath(engine, c.widget ? `w/${c.widget}/exists` : c.path);
          const review = { label: 'Review', run: () => engine.setSess('panel', 'conflicts') };
          if (c.kind === 'merged')
            toast({
              tone: 'ok',
              text: `Merged concurrent edits from ${c.winner.name} and ${c.loser.name} on ${label}.`,
              action: review,
            });
          else if (c.kind === 'value')
            toast({
              tone: 'warn',
              text: `Conflict on ${label}: ${c.winner.name}’s edit is in effect, ${c.loser.name}’s is kept for review.`,
              action: review,
            });
          else
            toast({
              tone: 'warn',
              text: `${label} was deleted on ${c.winner.name} but edited on ${c.loser.name}.`,
              action: review,
            });
        } else if (ev.type === 'reject') {
          toast({
            tone: 'err',
            text: `A change to ${labelForPath(engine, ev.op.path)} was refused (${ev.reason}). It was saved to your drafts.`,
            action: { label: 'View', run: () => engine.setSess('panel', 'conflicts') },
          });
        } else if (ev.type === 'reconnected') {
          toast({
            tone: 'ok',
            text: `Back online after ${Math.round(ev.offlineMs / 1000)}s. Replaying ${ev.replayed} queued change${ev.replayed > 1 ? 's' : ''}.`,
          });
        } else if (ev.type === 'reset') {
          toast({ tone: 'info', text: 'Workspace was reset on the server. Resynced from scratch.' });
        } else if (ev.type === 'away') {
          setAway({ ops: ev.ops, since: ev.since });
        } else if (ev.type === 'revoked') {
          setRevokedBy(ev.by);
        } else if (ev.type === 'denied') {
          setDenied({ reason: ev.reason, message: ev.message });
        }
      }),
    [toast],
  );

  const stage = e.sess<StageId>('stage') ?? 'connect';
  const panel = e.sess<string>('panel');

  return (
    <div className={`app kind-${e.me.kind} ${map ? 'mapping' : ''}`}>
      <SyncBackdrop mode={map ? 'map' : 'ambient'} />

      <div className="app-ui" ref={ui}>
        <TopBar
          onMap={() => setMap(true)}
          onUndo={() => doUndo()}
          onRedo={doRedo}
          onTour={() => setTour(true)}
          onShare={() => {
            const link = shareLink();
            void navigator.clipboard?.writeText(link).then(
              () => toast({ tone: 'ok', text: 'Link to this exact view copied. Anyone in the workspace opens it here.' }, 4000),
              () => toast({ tone: 'info', text: link }, 10000),
            );
          }}
        />
        {away && <AwayDigest ops={away.ops} since={away.since} onClose={() => setAway(null)} />}
        {handoff && (
          <div className="handoff" ref={banner}>
            <ArrowRightLeft size={18} />
            <div className="grow">
              <strong>Continue from {handoff.name}?</strong>{' '}
              <span className="muted">
                {handoff.summary} · {timeAgo(handoff.at)}
                {handoff.online ? '' : ' · that device is offline now'}
              </span>
            </div>
            <button
              className="btn primary sm"
              onClick={() => {
                adopt(handoff.device);
                playTeleport(handoff.device, handoff.name);
                setHandoff(null);
                setRestoreTick((t) => t + 1);
              }}
            >
              Resume here
            </button>
            <button
              className="icon-btn"
              aria-label="Dismiss"
              onClick={() => {
                engine.touch();
                setHandoff(null);
              }}
            >
              <X size={15} />
            </button>
          </div>
        )}
        <Stepper />
        <main>
          {!e.ready ? null : stage === 'connect' ? (
            <ConnectStage key="connect" />
          ) : stage === 'build' ? (
            <BuildStage key="build" />
          ) : (
            <PublishStage key="publish" />
          )}
        </main>
      </div>

      {!map && panel === 'conflicts' && <ConflictCenter />}
      {!map && panel === 'inspector' && <Inspector />}
      {!map && panel === 'access' && <AccessPanel />}

      {map && <MapHud onClose={() => setMap(false)} />}
      {bootDone && tour && !map && !revokedBy && !denied && <Tour onClose={() => setTour(false)} />}
      {revokedBy && <RevokedScreen by={revokedBy} />}
      {!revokedBy && denied && (denied.reason === 'no-access' || denied.reason === 'device-taken') && (
        <NoAccessScreen message={denied.message} />
      )}
      {!revokedBy && denied && (denied.reason === 'signed-out' || denied.reason === 'account-changed') && (
        <SignIn
          overlay
          notice={`${denied.message} ${
            e.pending.length
              ? `Your ${e.pending.length} unsynced change${e.pending.length > 1 ? 's are' : ' is'} safe on this device.`
              : ''
          }`}
          onDone={(a) => {
            if (a.user !== engine.me.user) return location.reload(); // a different person: start fresh as them
            setDenied(null);
            engine.resumeAfterSignIn();
          }}
        />
      )}

      {!bootDone && (
        <div className="boot-overlay" ref={bootEl}>
          <div className="boot-inner">
            <div className="boot-ring">
              <svg viewBox="0 0 92 92" className="spin" style={{ animationDuration: '2.4s' }}>
                <defs>
                  <linearGradient id="bootg" x1="0" x2="1">
                    <stop offset="0" stopColor="#c8f169" stopOpacity="0.2" />
                    <stop offset="1" stopColor="#c8f169" />
                  </linearGradient>
                </defs>
                <circle
                  cx="46"
                  cy="46"
                  r="40"
                  stroke="url(#bootg)"
                  strokeWidth="3"
                  fill="none"
                  strokeDasharray="180 80"
                  strokeLinecap="round"
                />
              </svg>
              <svg viewBox="0 0 92 92">
                <circle cx="46" cy="46" r="10" fill="#c8f169" style={{ filter: 'drop-shadow(0 0 12px rgba(200,241,105,.7))' }} />
              </svg>
            </div>
            <div className="boot-title">Reconstructing your workspace</div>
            <div className="boot-sub">
              replaying event log · #{e.lastSeq} · {e.status === 'online' ? 'synced' : e.status}
            </div>
          </div>
        </div>
      )}

      <div className="toasts" role="status" aria-live="polite">
        {toasts.map((t) => (
          <ToastView key={t.id} t={t} onDismiss={() => dismissToast(t.id)} />
        ))}
      </div>
    </div>
  );
}

function introTimeline(boot: HTMLElement | null, ui: HTMLElement | null, done: () => void): void {
  if (!ui) return done();
  const tl = gsap.timeline({ defaults: { ease: 'expo.out' } });
  if (boot) {
    tl.to(boot.querySelector('.boot-inner'), { scale: 0.9, opacity: 0, duration: 0.5, ease: 'power2.in' }).to(
      boot,
      { opacity: 0, duration: 0.7, onComplete: done },
      0.25,
    );
  } else done();
  if (reducedMotion) return;
  tl.from(ui.querySelector('.topbar'), { y: -60, opacity: 0, duration: 1 }, 0.35)
    .from(
      ui.querySelectorAll('.topbar > *'),
      { y: -14, opacity: 0, stagger: 0.04, duration: 0.7, clearProps: 'opacity,transform' },
      0.5,
    )
    .from(ui.querySelector('.brand-mark'), { rotation: -180, scale: 0.4, duration: 1.2, ease: 'elastic.out(1, 0.5)' }, 0.45)
    .from(ui.querySelector('.stepper'), { y: 20, opacity: 0, duration: 0.8 }, 0.6);
}

function ToastView({ t, onDismiss }: { t: Toast; onDismiss: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ref.current || reducedMotion) return;
    const tl = gsap.timeline();
    tl.from(ref.current, { y: 40, opacity: 0, scale: 0.92, duration: 0.6, ease: 'back.out(1.7)' }).fromTo(
      ref.current.querySelector('.ttl'),
      { scaleX: 1 },
      { scaleX: 0, duration: t.ms / 1000, ease: 'none' },
      0,
    );
    return () => {
      tl.kill();
    };
  }, [t.ms]);
  return (
    <div ref={ref} className={`toast ${t.tone}`}>
      <span>{t.text}</span>
      {t.action && (
        <button
          className="btn sm"
          onClick={() => {
            t.action!.run();
            onDismiss();
          }}
        >
          {t.action.label}
        </button>
      )}
      <button className="icon-btn sm" aria-label="Dismiss" onClick={onDismiss}>
        <X size={13} />
      </button>
      <div className="ttl" />
    </div>
  );
}

function MapHud({ onClose }: { onClose: () => void }) {
  const e = useEngine();
  const title = useRef<HTMLDivElement>(null);
  const hud = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (reducedMotion) return;
    const tl = gsap.timeline({ delay: 0.5 });
    tl.from(title.current, { y: -30, opacity: 0, duration: 0.9, ease: 'expo.out' }).from(
      hud.current,
      { y: 40, opacity: 0, duration: 0.9, ease: 'expo.out' },
      0.1,
    );
    return () => {
      tl.kill();
    };
  }, []);
  const devices = e.keys('sess/').filter((k) => k.endsWith('/name')).length;
  const online = e.presence.length;
  return (
    <>
      <div className="map-title" ref={title}>
        <h1>
          <span className="grad-text">Live sync map</span>
        </h1>
        <p>Every comet is a real operation travelling device → event log → devices.</p>
      </div>
      <div className="map-hud" ref={hud}>
        <h2>Constellation</h2>
        <div className="stat">
          <strong>#{e.lastSeq}</strong>
          <span>log position</span>
        </div>
        <div className="stat">
          <strong>
            {online}/{devices}
          </strong>
          <span>devices online</span>
        </div>
        <div className="stat">
          <strong>{e.pending.length}</strong>
          <span>in outbox</span>
        </div>
        <div className="legend">
          <span>
            <i style={{ background: '#c8f169', color: '#c8f169' }} />
            this device
          </span>
          <span>
            <i style={{ background: '#eeebe5', color: '#eeebe5' }} />
            online
          </span>
          <span>
            <i style={{ background: '#ff8a3d', color: '#ff8a3d' }} />
            offline / drafts
          </span>
          <span>
            <i style={{ background: '#5fd6a2', color: '#5fd6a2' }} />
            merge
          </span>
        </div>
        <button className="btn sm" onClick={() => e.setNetwork(!e.netEnabled)}>
          {e.netEnabled ? <WifiOff size={14} /> : <Wifi size={14} />}
          {e.netEnabled ? 'Go offline' : 'Go online'}
        </button>
        <button className="btn primary sm" onClick={onClose}>
          <X size={14} /> Back to app
        </button>
      </div>
    </>
  );
}

function TopBar({
  onMap,
  onUndo,
  onRedo,
  onShare,
  onTour,
}: {
  onMap: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onShare: () => void;
  onTour: () => void;
}) {
  const e = useEngine();
  const conflicts = openConflicts(e).length;
  const work = unfinishedWork(e);
  const unfinished = work.drafts.length + (work.wizard ? 1 : 0) + (work.addForm ? 1 : 0);
  const panel = e.sess<string>('panel');
  const toggle = (p: string) => e.setSess('panel', panel === p ? null : p);
  const DevIcon = KIND_ICON[e.me.kind] ?? Laptop;
  const role = e.role();
  const statusRef = useRef<HTMLDivElement>(null);
  const canUndo = peekUndo();
  const canRedo = peekRedo();

  // A little heartbeat on the status pill whenever ops leave or arrive.
  useEffect(
    () =>
      engine.onEvent((ev) => {
        if ((ev.type === 'sent' || ev.type === 'ops') && statusRef.current && !reducedMotion)
          gsap.fromTo(
            statusRef.current,
            { scale: 1.06 },
            // 'auto' only replaces an earlier scale pulse; `true` would also kill the intro fade and leave the pill invisible.
            { scale: 1, duration: 0.5, ease: 'elastic.out(1, 0.4)', overwrite: 'auto' },
          );
      }),
    [],
  );

  const status =
    e.status === 'online'
      ? { cls: 'ok', icon: <Cloud size={14} />, text: e.pending.length ? `Syncing ${e.pending.length}…` : 'All changes synced' }
      : e.status === 'connecting'
        ? { cls: 'mid', icon: <Loader size={14} className="spin" />, text: 'Connecting…' }
        : {
            cls: 'off',
            icon: <CloudOff size={14} />,
            text: `Offline · ${e.pending.length} change${e.pending.length === 1 ? '' : 's'} saved locally`,
          };

  return (
    <header className="topbar">
      <div className="brand">
        <svg viewBox="0 0 32 32" width="28" height="28" aria-hidden className="brand-mark">
          <rect width="32" height="32" rx="9" fill="#c8f169" />
          <path d="M9 16a7 7 0 1 1 7 7" stroke="#0f1206" strokeWidth="3" fill="none" strokeLinecap="round" />
          <circle cx="16" cy="23" r="2.5" fill="#0f1206" />
        </svg>
        <span className="hide-sm">Continuum</span>
      </div>
      <input
        className="doc-title"
        data-sync="doc/title"
        aria-label="Dashboard title"
        value={e.get<string>('doc/title') ?? ''}
        onChange={(ev) => e.set('doc/title', ev.target.value)}
        disabled={!e.canEdit()}
      />
      <div className={`status ${status.cls}`} title={`Log position #${e.lastSeq}`} ref={statusRef}>
        {e.status === 'online' ? <span className="beacon" /> : status.icon}
        <span>{status.text}</span>
      </div>
      <div className="spacer" />
      {unfinished > 0 && (
        <span className="pill subtle" title="Unfinished work that follows you to every device">
          {unfinished} in progress
        </span>
      )}
      <div className="btn-group">
        <button
          className="icon-btn"
          onClick={onUndo}
          disabled={!canUndo}
          aria-label="Undo"
          title={
            canUndo
              ? `Undo ${canUndo.label}${canUndo.device !== e.me.device ? ` (from ${canUndo.deviceName})` : ''} · ⌘Z`
              : 'Nothing to undo'
          }
        >
          <Undo2 size={15} />
        </button>
        <button
          className="icon-btn"
          onClick={onRedo}
          disabled={!canRedo}
          aria-label="Redo"
          title={canRedo ? `Redo ${canRedo.label} · ⇧⌘Z` : 'Nothing to redo'}
        >
          <Redo2 size={15} />
        </button>
      </div>
      <button className="btn sm wide-only" onClick={onShare} aria-label="Share view" title="Copy a link to this exact view">
        <Link2 size={14} />
        <span>Share view</span>
      </button>
      <button className="btn sm wide-only" onClick={onMap} aria-label="Sync map" title="Live 3D sync map">
        <Orbit size={14} />
        <span>Sync map</span>
      </button>
      {/* Simulation controls live apart from the product's own buttons. */}
      <Menu
        label="Demo"
        icon={<FlaskConical size={14} />}
        className={e.netEnabled ? '' : 'warn'}
        items={[
          {
            label: e.netEnabled ? 'Go offline' : 'Go online',
            hint: 'Simulate losing or regaining the network on this device',
            icon: e.netEnabled ? <WifiOff size={15} /> : <Wifi size={15} />,
            onSelect: () => e.setNetwork(!e.netEnabled),
          },
          {
            label: 'Open as tablet',
            hint: 'A second device, signed in as you',
            icon: <Tablet size={15} />,
            onSelect: () => openDevice({ name: 'Tablet', kind: 'tablet' }),
          },
          {
            label: 'Open as phone',
            icon: <Smartphone size={15} />,
            onSelect: () => openDevice({ name: 'Phone', kind: 'phone' }),
          },
          {
            label: 'Crash this tab',
            hint: 'No save, no unload handlers',
            icon: <Zap size={15} />,
            onSelect: () => e.crash(),
            danger: true,
          },
          'divider',
          { label: 'Show the 60-second tour', icon: <Compass size={15} />, onSelect: onTour },
        ]}
      />
      <button
        className={`btn sm ${panel === 'conflicts' ? 'on' : ''}`}
        onClick={() => toggle('conflicts')}
        aria-label="Conflicts"
        title="Conflicts & merges"
      >
        <GitMerge size={14} />
        <span className="hide-sm">Conflicts</span>
        {conflicts > 0 && <span className="count">{conflicts}</span>}
      </button>
      <button
        className={`btn sm wide-only ${panel === 'inspector' ? 'on' : ''}`}
        onClick={() => toggle('inspector')}
        aria-label="Inspector"
        title="State inspector"
      >
        <Layers size={14} />
        <span>Inspector</span>
      </button>
      <Menu
        label="More"
        className="narrow-only"
        showLabel={false}
        icon={<MoreHorizontal size={15} />}
        items={[
          { label: 'Share this view', icon: <Link2 size={15} />, onSelect: onShare },
          { label: 'Sync map', icon: <Orbit size={15} />, onSelect: onMap },
          { label: 'State inspector', icon: <Layers size={15} />, onSelect: () => toggle('inspector') },
          { label: 'Access & devices', icon: <Users size={15} />, onSelect: () => toggle('access') },
        ]}
      />
      <button
        className={`device-chip ${panel === 'access' ? 'on' : ''}`}
        onClick={() => toggle('access')}
        title={`${e.me.name} · access & devices`}
      >
        <DevIcon size={15} />
        <span className="hide-sm">{e.me.name}</span>
        <span className="who">
          {role === 'viewer' ? <Lock size={11} /> : <Users size={11} />} {e.me.user}
        </span>
      </button>
    </header>
  );
}
