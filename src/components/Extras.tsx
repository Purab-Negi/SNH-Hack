/**
 * Features beyond the brief that a "resume anywhere" product needs:
 *  • "While you were away" digest       • live presence / soft locks
 *  • remote sign-out of a lost device   • shareable view links
 */
import { useLayoutEffect, useRef } from 'react';
import { Clock3, GitMerge, LogOut, ShieldOff, X } from 'lucide-react';
import { engine, useEngine } from '../sync/instance.ts';
import type { Conflict, ServerOp } from '../../shared/protocol.ts';
import { timeAgo } from '../handoff.ts';
import { gsap, reducedMotion } from '../motion.ts';
import { peersOn, type Peer } from '../features/presence.ts';
import { deviceKey } from '../sync/account.ts';
import { signOutHere } from '../features/signOut.ts';

export function PeerChips({ peers }: { peers: Peer[] }) {
  if (!peers.length) return null;
  return (
    <span className="peers" title={peers.map((p) => `${p.mine ? 'You on ' : `${p.user} on `}${p.name}`).join(', ') + ' editing'}>
      {peers.slice(0, 3).map((p) => (
        <span key={p.device} className={`peer ${p.mine ? 'mine' : ''}`}>
          {(p.mine ? p.name : p.user).slice(0, 1).toUpperCase()}
        </span>
      ))}
    </span>
  );
}

/** Inline hint above a field someone else is typing in (soft lock). */
export function FieldPeer({ widgetId, field }: { widgetId: string; field: string }) {
  const peers = peersOn(widgetId).filter((p) => p.field === field);
  if (!peers.length) return null;
  const p = peers[0];
  return (
    <span className="field-peer">
      <i />
      {p.mine ? `You’re also editing this on ${p.name}` : `${p.user} is typing here (${p.name})`}
    </span>
  );
}

// ------------------------------------------------------------------ away digest
interface DigestItem {
  key: string;
  who: string;
  verb: string;
  target: string;
  fields: string[];
  count: number;
  at: number;
  widget?: string;
}

function summarize(ops: ServerOp[]): DigestItem[] {
  const items = new Map<string, DigestItem>();
  for (const op of ops) {
    const who =
      op.user === engine.me.user
        ? `You on ${engine.get<string>(engine.sp('name', op.device)) ?? op.device}`
        : `${op.user} (${engine.get<string>(engine.sp('name', op.device)) ?? op.device})`;
    let verb = 'edited';
    let target = op.path;
    let field = '';
    let widget: string | undefined;
    const m = /^w\/([^/]+)\/([^/]+)$/.exec(op.path);
    if (m) {
      widget = m[1];
      target = `“${engine.get<string>(`w/${m[1]}/title`) ?? m[1]}”`;
      if (m[2] === 'exists') verb = op.value ? 'added' : 'deleted';
      else field = m[2] === 'order' ? 'position' : m[2];
    } else if (op.path === 'doc/title') {
      verb = 'renamed';
      target = `the dashboard to “${String(op.value)}”`;
    } else if (op.path === 'doc/source') {
      verb = 'connected';
      target = 'a data source';
    } else if (op.path === 'doc/published') {
      verb = 'published';
      target = `v${(op.value as { version?: number })?.version ?? ''}`;
    }
    const key = `${op.device}|${widget ?? op.path}|${verb}`;
    const it = items.get(key) ?? { key, who, verb, target, fields: [], count: 0, at: 0, widget };
    it.count++;
    it.at = Math.max(it.at, op.at);
    it.target = target;
    if (field && !it.fields.includes(field)) it.fields.push(field);
    items.set(key, it);
  }
  return [...items.values()].sort((a, b) => b.at - a.at);
}

function duration(ms: number): string {
  const m = Math.round(ms / 60000);
  if (m < 60) return `${Math.max(1, m)} min`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ${m % 60 ? `${m % 60}m` : ''}`.trim();
  return `${Math.floor(h / 24)}d ${h % 24}h`;
}

export function AwayDigest({ ops, since, onClose }: { ops: ServerOp[]; since: number; onClose: () => void }) {
  const e = useEngine();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ref.current || reducedMotion) return;
    const tl = gsap.timeline({ delay: 0.6 });
    tl.from(ref.current, { y: -20, opacity: 0, duration: 0.7, ease: 'expo.out' }).from(
      ref.current.querySelectorAll('li'),
      { x: -12, opacity: 0, stagger: 0.05, duration: 0.4 },
      0.2,
    );
    return () => {
      tl.kill();
    };
  }, []);
  const items = summarize(ops);
  const devices = new Set(ops.map((o) => o.device)).size;
  const conflicts = e
    .keys('conf/')
    .map((k) => e.get<Conflict>(k))
    .filter((c): c is Conflict => !!c && c.status === 'open' && c.at >= since);
  const go = (w?: string) => {
    e.setSess('stage', 'build');
    if (w && e.get(`w/${w}/exists`)) e.setSess('selected', w);
  };
  return (
    <section className="away" ref={ref} aria-label="While you were away">
      <div className="away-head">
        <Clock3 size={18} />
        <div className="grow">
          <strong>While you were away</strong>
          <span className="muted">
            {' '}
            · {since ? duration(Date.now() - since) : 'since your last visit'} · {ops.length} change{ops.length === 1 ? '' : 's'}{' '}
            from {devices} device{devices === 1 ? '' : 's'}
          </span>
        </div>
        {conflicts.length > 0 && (
          <button className="btn sm warn" onClick={() => e.setSess('panel', 'conflicts')}>
            <GitMerge size={13} /> {conflicts.length} need a decision
          </button>
        )}
        <button className="icon-btn" aria-label="Dismiss" onClick={onClose}>
          <X size={15} />
        </button>
      </div>
      <ul>
        {items.slice(0, 6).map((it) => (
          <li key={it.key}>
            <span className="who">{it.who}</span>
            <span className="what">
              {it.verb} {it.target}
              {it.fields.length ? <span className="muted"> · {it.fields.join(', ')}</span> : null}
              {it.count > 1 ? <span className="muted"> · {it.count} edits</span> : null}
            </span>
            <span className="muted small">{timeAgo(it.at)}</span>
            {it.widget && it.verb !== 'deleted' && (
              <button className="btn sm ghost" onClick={() => go(it.widget)}>
                Show
              </button>
            )}
          </li>
        ))}
      </ul>
      {items.length > 6 && <div className="muted small">and {items.length - 6} more in Inspector → Op log</div>}
    </section>
  );
}

// ------------------------------------------------------------------ remote sign-out
export function RevokedScreen({ by }: { by: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ref.current || reducedMotion) return;
    gsap.from(ref.current.querySelector('.revoked-card'), { y: 30, opacity: 0, scale: 0.96, duration: 0.8, ease: 'expo.out' });
  }, []);
  const fresh = () => {
    const u = new URL(location.href);
    u.searchParams.set('device', `${engine.me.kind}-${Math.random().toString(36).slice(2, 6)}`);
    try {
      localStorage.removeItem(deviceKey(engine.me.user));
    } catch {
      /* ignore */
    }
    location.href = u.toString();
  };
  return (
    <div className="revoked" ref={ref} role="alertdialog" aria-label="Device signed out">
      <div className="revoked-card">
        <div className="revoked-icon">
          <ShieldOff size={26} />
        </div>
        <h2>This device was signed out</h2>
        <p className="muted">
          {by} signed this device out remotely. Everything this device stored for the workspace (drafts, queued changes, cached
          data and UI state) has been erased. Nothing it had queued was sent.
        </p>
        <button className="btn primary" onClick={fresh}>
          Sign in as a new device
        </button>
      </div>
    </div>
  );
}

/** The server refused this workspace: no access, or this device id belongs to someone else. */
export function NoAccessScreen({ message }: { message: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ref.current || reducedMotion) return;
    gsap.from(ref.current.querySelector('.revoked-card'), { y: 30, opacity: 0, scale: 0.96, duration: 0.8, ease: 'expo.out' });
  }, []);
  const mine = () => {
    const u = new URL(location.href);
    u.search = '';
    u.searchParams.set('ws', engine.me.user);
    location.href = u.toString();
  };
  return (
    <div className="revoked" ref={ref} role="alertdialog" aria-label="No access">
      <div className="revoked-card">
        <div className="revoked-icon">
          <ShieldOff size={26} />
        </div>
        <h2>You can’t open this workspace</h2>
        <p className="muted">{message}</p>
        <div className="row wrap" style={{ justifyContent: 'center' }}>
          <button className="btn primary" onClick={mine}>
            Open my own workspace
          </button>
          <button className="btn ghost" onClick={() => void signOutHere()}>
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </div>
    </div>
  );
}
