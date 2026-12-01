import { useEffect, useRef } from 'react';
import { engine } from '../sync/instance.ts';
import { layerOf, type Conflict } from '../../shared/protocol.ts';
import { reducedMotion } from '../motion.ts';
import { SyncScene, type NodeInfo } from './SyncScene.ts';
import { syncScene } from './sceneHandle.ts';

function devices(): NodeInfo[] {
  const me = engine.me.device;
  return engine
    .keys('sess/')
    .filter((k) => k.endsWith('/name'))
    .map((k) => k.split('/')[1])
    .filter((d) => !engine.get(`revoked/${d}`))
    .map((d) => ({
      id: d,
      name: engine.get<string>(engine.sp('name', d)) ?? d,
      kind: engine.get<string>(engine.sp('kind', d)) ?? 'laptop',
      online: d === me ? engine.status === 'online' : engine.isOnline(d),
      me: d === me,
      at: engine.get<number>(engine.sp('at', d)) ?? 0,
    }))
    .sort((a, b) => Number(b.me) - Number(a.me) || b.at - a.at)
    .slice(0, 10);
}

export function SyncBackdrop({ mode }: { mode: 'ambient' | 'map' }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const labels = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!canvas.current || !labels.current) return;
    let scene: SyncScene;
    try {
      scene = new SyncScene(canvas.current, labels.current, reducedMotion);
    } catch {
      return; // no WebGL: the CSS aurora still looks good on its own
    }
    syncScene.current = scene;

    let pending = false;
    const sync = () => {
      if (pending) return;
      pending = true;
      setTimeout(() => {
        pending = false;
        scene.setNodes(devices());
      }, 250);
    };
    scene.setNodes(devices());
    const unsub = engine.subscribe(sync);

    // Throttle comets per device so fast typing reads as a stream, not a blizzard.
    const last = new Map<string, number>();
    const fly = (from: string, kind: 'doc' | 'user' | 'system') => {
      const now = performance.now();
      if (now - (last.get(from) ?? 0) < 140) return;
      last.set(from, now);
      const others = devices()
        .filter((d) => d.id !== from && d.online)
        .map((d) => d.id);
      scene.pulse(from, others, kind);
    };

    const unev = engine.onEvent((ev) => {
      if (ev.type === 'sent') {
        const op = ev.ops.find((o) => layerOf(o.path) !== 'session');
        if (op) fly(engine.me.device, layerOf(op.path) === 'user' ? 'user' : 'doc');
      } else if (ev.type === 'ops') {
        if (ev.ops.some((o) => o.device === 'server' && o.path.startsWith('data/'))) scene.dataArrived();
        for (const op of ev.ops) {
          if (op.device === engine.me.device || layerOf(op.path) === 'session' || op.device === 'server') continue;
          fly(op.device, layerOf(op.path) === 'user' ? 'user' : 'doc');
        }
      } else if (ev.type === 'conflict') {
        const c: Conflict = ev.conflict;
        scene.conflict(c.kind === 'merged' ? 'merged' : c.kind === 'value' ? 'value' : 'structural');
      }
    });

    return () => {
      unsub();
      unev();
      scene.dispose();
      syncScene.current = null;
    };
  }, []);

  useEffect(() => {
    syncScene.current?.setMode(mode);
  }, [mode]);

  return (
    <>
      <div className="aurora" aria-hidden>
        <span />
        <span />
        <span />
      </div>
      <canvas ref={canvas} className="sync-canvas" aria-hidden />
      <div ref={labels} className="sync-labels" aria-hidden />
      <div className="grain" aria-hidden />
    </>
  );
}
