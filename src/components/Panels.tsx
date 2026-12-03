import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { gsap, reducedMotion } from '../motion.ts';
import {
  Check,
  GitMerge,
  History,
  Laptop,
  LogOut,
  RotateCcw,
  Smartphone,
  Tablet,
  Trash2,
  Undo2,
  UserPlus,
  X,
} from 'lucide-react';
import { useEngine } from '../sync/instance.ts';
import { LINK_ACL, layerOf, type Conflict, type LinkAccess, type Reg, type Role, type ServerOp } from '../../shared/protocol.ts';
import { signOutHere } from '../features/signOut.ts';
import { FIELD_LABEL, describeValue, deviceName, fmtValue, labelForPath, listWidgets } from '../model/dash.ts';
import { describeSession, openDevice, timeAgo } from '../handoff.ts';
import { WidgetCard } from './Widgets.tsx';
import { historyGroup } from '../sync/history.ts';
import { KIND_ICON } from './kindIcon.ts';

function Drawer({
  title,
  children,
  onClose,
  wide,
}: {
  title: string;
  children: React.ReactNode;
  onClose: () => void;
  wide?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || reducedMotion) return;
    const tl = gsap.timeline();
    tl.from(el, {
      x: 80,
      opacity: 0,
      rotationY: -8,
      transformPerspective: 1200,
      duration: 0.7,
      ease: 'expo.out',
      clearProps: 'transform,opacity',
    }).from(
      el.querySelectorAll('.drawer-body > *'),
      { y: 18, opacity: 0, duration: 0.5, stagger: 0.04, clearProps: 'transform,opacity' },
      0.1,
    );
    return () => {
      tl.kill();
    };
  }, []);
  const close = () => {
    if (!ref.current || reducedMotion) return onClose();
    gsap.to(ref.current, { x: 60, opacity: 0, duration: 0.3, ease: 'power2.in', onComplete: onClose });
  };
  return (
    <aside className={`drawer ${wide ? 'wide' : ''}`} aria-label={title} ref={ref}>
      <div className="drawer-head">
        <h2>{title}</h2>
        <button className="icon-btn" onClick={close} aria-label="Close panel">
          <X size={16} />
        </button>
      </div>
      <div className="drawer-body">{children}</div>
    </aside>
  );
}

// ---------------------------------------------------------------- conflicts
export function ConflictCenter() {
  const e = useEngine();
  const close = () => e.setSess('panel', null);
  const all = e
    .keys('conf/')
    .map((k) => e.get<Conflict>(k))
    .filter((c): c is Conflict => !!c)
    .sort((a, b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.at - a.at);
  const canEdit = e.canEdit();

  const done = (c: Conflict, resolution: string) =>
    e.set(`conf/${c.id}`, { ...c, status: 'resolved', resolution: `${resolution} · ${e.me.name}` });

  return (
    <Drawer title="Conflicts & merges" onClose={close}>
      <p className="muted small">
        Edits made concurrently (usually while a device was offline) are never silently dropped. Text edits to different parts of
        a field are merged automatically. Everything else is resolved deterministically and then shown here for review.
      </p>
      {all.length === 0 && (
        <div className="empty">No conflicts yet. Take a device offline, edit the same field on two devices, then reconnect.</div>
      )}
      {all.slice(0, 30).map((c) => {
        const structural = c.kind === 'edit-deleted' || c.kind === 'deleted-edited';
        const wid = c.widget ?? /^w\/([^/]+)/.exec(c.path)?.[1];
        return (
          <div key={c.id} className={`conflict ${c.status}`}>
            <div className="conflict-head">
              <span className={`badge ${c.kind}`}>
                {c.kind === 'merged' ? (
                  <>
                    <GitMerge size={11} /> auto-merged
                  </>
                ) : structural ? (
                  'edit vs delete'
                ) : (
                  'concurrent edit'
                )}
              </span>
              <strong>{labelForPath(e, structural && wid ? `w/${wid}/exists` : c.path)}</strong>
              <span className="muted small">{timeAgo(c.at)}</span>
            </div>

            {c.kind === 'merged' ? (
              <div className="versions three">
                <div>
                  <span className="who">{c.winner.name}</span>
                  <code>{fmtValue(c.winner.value)}</code>
                </div>
                <div>
                  <span className="who">{c.loser.name}</span>
                  <code>{fmtValue(c.loser.value)}</code>
                </div>
                <div className="result">
                  <span className="who">Merged</span>
                  <code>{fmtValue(c.result)}</code>
                </div>
              </div>
            ) : structural ? (
              <div className="versions">
                <div className="win">
                  <span className="who">{c.winner.name}</span>
                  <code>deleted the widget</code>
                </div>
                <div>
                  <span className="who">{c.loser.name}</span>
                  <code>
                    changed the {FIELD_LABEL[c.field ?? ''] ?? c.field} →{' '}
                    {c.field && wid ? describeValue(e, `w/${wid}/${c.field}`, c.loser.value) : fmtValue(c.loser.value)}
                  </code>
                </div>
              </div>
            ) : (
              <div className="versions">
                <div className="win">
                  <span className="who">
                    {c.winner.name} <em>in effect</em>
                  </span>
                  <code>{describeValue(e, c.path, c.winner.value)}</code>
                </div>
                <div>
                  <span className="who">{c.loser.name}</span>
                  <code>{describeValue(e, c.path, c.loser.value)}</code>
                </div>
              </div>
            )}

            {c.status === 'resolved' ? (
              <div className="muted small resolved-note">
                <Check size={12} /> {c.resolution}
              </div>
            ) : (
              canEdit && (
                <div className="row wrap">
                  {c.kind === 'value' && (
                    <>
                      <button className="btn sm" onClick={() => done(c, `Kept ${c.winner.name}’s version`)}>
                        Keep {c.winner.name}’s
                      </button>
                      <button
                        className="btn sm"
                        onClick={() => {
                          e.set(c.path, c.loser.value);
                          done(c, `Switched to ${c.loser.name}’s version`);
                        }}
                      >
                        Use {c.loser.name}’s
                      </button>
                    </>
                  )}
                  {c.kind === 'merged' && (
                    <>
                      <button className="btn sm" onClick={() => done(c, 'Merge accepted')}>
                        <Check size={13} /> Looks right
                      </button>
                      <button
                        className="btn sm ghost"
                        onClick={() => {
                          e.set(c.path, c.winner.value);
                          done(c, `Reverted to ${c.winner.name}’s`);
                        }}
                      >
                        Use {c.winner.name}’s
                      </button>
                      <button
                        className="btn sm ghost"
                        onClick={() => {
                          e.set(c.path, c.loser.value);
                          done(c, `Reverted to ${c.loser.name}’s`);
                        }}
                      >
                        Use {c.loser.name}’s
                      </button>
                    </>
                  )}
                  {structural && wid && (
                    <>
                      <button
                        className="btn sm"
                        onClick={() => {
                          e.set(`w/${wid}/exists`, true);
                          done(c, 'Restored the widget with the edits');
                        }}
                      >
                        <Undo2 size={13} /> Restore with edits
                      </button>
                      <button
                        className="btn sm ghost"
                        onClick={() => {
                          e.set(`w/${wid}/exists`, false);
                          done(c, 'Kept it deleted');
                        }}
                      >
                        <Trash2 size={13} /> Keep deleted
                      </button>
                    </>
                  )}
                </div>
              )
            )}
          </div>
        );
      })}
      <Rescued />
    </Drawer>
  );
}

function Rescued() {
  const e = useEngine();
  const items = e
    .keys(e.up('rescued/'))
    .map((k) => ({ k, v: e.get<{ path: string; value: unknown; reason: string; at: number; kind?: string }>(k) }))
    .filter((x) => x.v);
  if (!items.length) return null;
  return (
    <>
      <h3 className="section-title">Rescued changes</h3>
      <p className="muted small">
        Changes the server couldn’t apply as-is — refused after a permission change, or an older draft replaced by a newer one
        from another device. Nothing was thrown away.
      </p>
      {items.map(({ k, v }) => (
        <div key={k} className="conflict open">
          <div className="conflict-head">
            <span className="badge rejected">{v!.kind === 'older-draft' ? 'older draft' : 'rejected'}</span>
            <strong>{labelForPath(e, v!.path)}</strong>
          </div>
          <code>{fmtValue(v!.value)}</code>
          <div className="muted small">{v!.reason}</div>
          <div className="row">
            <button className="btn sm" disabled={!e.canEdit()} onClick={() => (e.set(v!.path, v!.value), e.set(k, null))}>
              Re-apply
            </button>
            <button className="btn sm ghost" onClick={() => e.set(k, null)}>
              Dismiss
            </button>
          </div>
        </div>
      ))}
    </>
  );
}

// ---------------------------------------------------------------- inspector
const TABS = [
  { id: 'devices', label: 'Devices' },
  { id: 'ops', label: 'Op log' },
  { id: 'outbox', label: 'Outbox' },
  { id: 'history', label: 'Time travel' },
] as const;

export function Inspector() {
  const e = useEngine();
  const tab = e.sess<string>('inspTab') ?? 'devices';
  const counts = e.layerCounts();
  return (
    <Drawer title="State inspector" onClose={() => e.setSess('panel', null)} wide>
      <div className="layer-stats">
        {(['doc', 'user', 'session', 'system'] as const).map((l) => (
          <div key={l} className={`ls l-${l}`}>
            <strong>{counts[l]}</strong>
            <span>{l === 'doc' ? 'document' : l === 'user' ? 'unsaved work' : l === 'session' ? 'UI session' : 'system'}</span>
          </div>
        ))}
        <div className="ls">
          <strong>#{e.lastSeq}</strong>
          <span>log position</span>
        </div>
        <div className="ls">
          <strong>{e.pending.length}</strong>
          <span>in outbox</span>
        </div>
      </div>
      <div className="tabs">
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => e.setSess('inspTab', t.id, { activity: false })}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'devices' && <Devices />}
      {tab === 'ops' && <OpLog />}
      {tab === 'outbox' && <Outbox />}
      {tab === 'history' && <TimeTravel />}
    </Drawer>
  );
}

function Devices() {
  const e = useEngine();
  const devices = e
    .keys('sess/')
    .filter((k) => k.endsWith('/name'))
    .map((k) => k.split('/')[1])
    .map((d) => ({
      d,
      name: e.get<string>(e.sp('name', d)) ?? d,
      kind: e.get<string>(e.sp('kind', d)) ?? 'laptop',
      user: e.get<string>(e.sp('user', d)) ?? '?',
      at: e.get<number>(e.sp('at', d)) ?? 0,
      online: d === e.me.device ? e.status === 'online' : e.isOnline(d),
      revoked: !!e.get(`revoked/${d}`),
    }))
    .sort((a, b) => b.at - a.at);
  const canRevoke = (user: string) => e.role() === 'owner' || user === e.me.user;
  const boot = e.boot;
  return (
    <>
      <div className="row wrap" style={{ marginBottom: 12 }}>
        <button className="btn sm" onClick={() => openDevice({ name: 'Tablet', kind: 'tablet' })}>
          <Tablet size={14} /> Open as tablet
        </button>
        <button className="btn sm" onClick={() => openDevice({ name: 'Phone', kind: 'phone' })}>
          <Smartphone size={14} /> Open as phone
        </button>
      </div>
      <div className="boot-info">
        <strong>How this device booted:</strong>{' '}
        {boot.mode === 'snapshot'
          ? `one compact snapshot (${boot.registers} registers) instead of replaying ${boot.logOps} ops`
          : boot.mode === 'replay'
            ? `local state + ${boot.replayed} missed ops replayed`
            : 'from local storage (no server contact yet)'}
        {e.tabCount() > 1 ? ` · ${e.tabCount()} tabs of this device are open and kept in sync` : ''}
      </div>
      <ul className="device-list">
        {devices.map((x) => {
          const Icon = KIND_ICON[x.kind] ?? Laptop;
          return (
            <li key={x.d} className={`${x.d === e.me.device ? 'me' : ''} ${x.revoked ? 'revoked-row' : ''}`}>
              <Icon size={18} />
              <div className="grow">
                <div>
                  <strong>{x.name}</strong> <span className="muted small">· {x.user}</span>
                  {x.d === e.me.device && <span className="tag">this device</span>}
                </div>
                <div className="muted small">{describeSession(x.d)}</div>
              </div>
              <div className="right">
                <span className={`dot ${x.online ? 'on' : ''}`} />
                <span className="muted small">{x.revoked ? 'signed out' : x.online ? 'online' : 'offline'}</span>
                <div className="muted small">{x.at ? timeAgo(x.at) : '—'}</div>
                {x.d !== e.me.device && !x.revoked && canRevoke(x.user) && (
                  <button
                    className="btn sm ghost danger"
                    onClick={() => {
                      if (
                        confirm(
                          `Sign out ${x.name}? It will erase its local data for this workspace the moment it reconnects, and anything it has queued will be discarded.`,
                        )
                      )
                        e.revokeDevice(x.d);
                    }}
                  >
                    Sign out
                  </button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function OpRow({ op, name }: { op: ServerOp; name: string }) {
  const l = layerOf(op.path);
  return (
    <li className="op">
      <span className="seq">#{op.seq}</span>
      <span className={`chip l-${l}`}>{l}</span>
      <span className="op-dev">{name}</span>
      <code className="op-path">{op.path}</code>
      <code className="op-val">{fmtValue(op.value)}</code>
      {!op.applied && <span className="flag lost">lost LWW</span>}
      {op.orig !== undefined && <span className="flag merged">merged</span>}
    </li>
  );
}

function OpLog() {
  const e = useEngine();
  const [hideSession, setHide] = useState(true);
  const ops = e.feed
    .filter((o) => !hideSession || layerOf(o.path) !== 'session')
    .slice(-80)
    .reverse();
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={hideSession} onChange={(ev) => setHide(ev.target.checked)} /> Hide UI-session ops
      </label>
      <ul className="op-list">
        {ops.map((o) => (
          <OpRow key={o.seq} op={o} name={deviceName(e, o.device)} />
        ))}
      </ul>
    </>
  );
}

function Outbox() {
  const e = useEngine();
  return (
    <>
      <p className="muted small">
        Ops written locally and stored in IndexedDB, waiting for the server to confirm them. While offline the outbox compacts, so
        only the latest value per field is sent.
      </p>
      {e.pending.length === 0 && <div className="empty">Outbox empty. Everything is confirmed.</div>}
      <ul className="op-list">
        {e.pending.map((p) => (
          <li key={p.id} className="op">
            <span className={`chip l-${layerOf(p.path)}`}>{layerOf(p.path)}</span>
            <code className="op-path">{p.path}</code>
            <code className="op-val">{fmtValue(p.value)}</code>
            <span className="muted small">
              {p.sent ? 'sent' : 'queued'} · {timeAgo(p.queuedAt)}
            </span>
          </li>
        ))}
      </ul>
      {e.rejected.length > 0 && (
        <>
          <h3 className="section-title">Rejected by server</h3>
          <ul className="op-list">
            {e.rejected.map((r) => (
              <li key={r.op.id} className="op">
                <code className="op-path">{r.op.path}</code>
                <span className="flag lost">{r.reason}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </>
  );
}

function replay(log: ServerOp[], upto: number): Map<string, Reg> {
  const m = new Map<string, Reg>();
  for (const op of log) {
    if (op.seq > upto) break;
    // document + the source data as it was then, so charts show the numbers of that moment
    if (op.applied && (layerOf(op.path) === 'doc' || op.path.startsWith('data/')))
      m.set(op.path, { value: op.value, hlc: op.rhlc ?? op.hlc, device: op.device, user: op.user, seq: op.seq });
  }
  return m;
}

function TimeTravel() {
  const e = useEngine();
  const [log, setLog] = useState<ServerOp[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [cursor, setCursor] = useState(0);
  const docOps = useMemo(() => (log ?? []).filter((o) => layerOf(o.path) === 'doc'), [log]);

  const load = () =>
    e
      .fetchLog()
      .then((l) => {
        setLog(l);
        setErr(null);
        const d = l.filter((o) => layerOf(o.path) === 'doc');
        setCursor(d.length ? d.length - 1 : 0);
      })
      .catch(() => setErr('Time travel reads the server log, so it needs a connection.'));
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (err) return <div className="empty">{err}</div>;
  if (!log) return <div className="empty">Loading log…</div>;
  const at = docOps[cursor];
  const state = replay(log, at?.seq ?? 0);
  const get = (p: string) => state.get(p)?.value;
  const list = listWidgets(get, state.keys());

  const restore = () =>
    historyGroup(`restoring version #${at?.seq ?? 0}`, () => {
      for (const [p, r] of state) if (p !== 'doc/published' && layerOf(p) === 'doc') e.set(p, r.value);
      for (const k of e.keys('w/')) if (k.endsWith('/exists') && !state.has(k)) e.set(k, false);
    });

  return (
    <div className="tt">
      <p className="muted small">
        The document is event-sourced. Drag through every change ever made and rebuild the dashboard exactly as it was at that
        moment.
      </p>
      <div className="tt-bar">
        <History size={15} />
        <input
          type="range"
          min={0}
          max={Math.max(0, docOps.length - 1)}
          value={cursor}
          onChange={(ev) => setCursor(Number(ev.target.value))}
          aria-label="Point in history"
        />
        <span className="mono small">
          {cursor + 1}/{docOps.length}
        </span>
        <button className="icon-btn" onClick={() => void load()} aria-label="Refresh log">
          <RotateCcw size={14} />
        </button>
      </div>
      {at && (
        <div className="tt-at">
          <strong>#{at.seq}</strong> {deviceName(e, at.device)} set <code>{labelForPath(e, at.path)}</code> →{' '}
          <code>{fmtValue(at.value)}</code> · {new Date(at.at).toLocaleTimeString()}
        </div>
      )}
      <div className="tt-preview">
        <div className="tt-title">{String(get('doc/title') ?? '')}</div>
        <div className="grid mini">
          {list.map((w) => (
            <WidgetCard key={w.id} w={w} get={get} readOnly />
          ))}
        </div>
      </div>
      <button className="btn" onClick={restore} disabled={!e.canEdit()}>
        <Undo2 size={14} /> Restore this version (as new changes)
      </button>
    </div>
  );
}

// ---------------------------------------------------------------- access
export function AccessPanel() {
  const e = useEngine();
  const [invite, setInvite] = useState('');
  const users = new Set<string>();
  for (const k of e.keys('acl/')) if (k !== LINK_ACL && e.get(k)) users.add(k.split('/')[1]);
  for (const k of e.keys('sess/')) if (k.endsWith('/user')) users.add(String(e.get(k)));
  const isOwner = e.role() === 'owner';
  const link = (e.get<LinkAccess>(LINK_ACL) ?? 'editor') as LinkAccess;
  const LINK_LABEL: Record<LinkAccess, string> = { editor: 'can edit', viewer: 'can view', none: 'no access' };
  const add = () => {
    const u = invite.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(u)) return;
    e.set(`acl/${u}`, 'editor');
    setInvite('');
  };
  return (
    <Drawer title="Access & devices" onClose={() => e.setSess('panel', null)}>
      <p className="muted small">
        Permissions are part of the state. A change made offline is checked against the permissions in force when it reaches the
        server. If it’s refused, it’s rescued into the author’s drafts.
      </p>
      <label className="field">
        <span>Anyone signed in with the link</span>
        <select value={link} disabled={!isOwner} onChange={(ev) => e.set(LINK_ACL, ev.target.value as LinkAccess)}>
          <option value="editor">Can edit</option>
          <option value="viewer">Can view</option>
          <option value="none">No access (people listed below only)</option>
        </select>
      </label>
      <ul className="device-list">
        {[...users].sort().map((u) => {
          const explicit = e.get<Role>(`acl/${u}`);
          return (
            <li key={u}>
              <div className="avatar">{u[0]?.toUpperCase()}</div>
              <div className="grow">
                <strong>{u}</strong>
                {u === e.me.user && <span className="tag">you</span>}
              </div>
              <select
                aria-label={`Access for ${u}`}
                value={explicit ?? ''}
                disabled={!isOwner || u === e.me.user}
                onChange={(ev) => e.set(`acl/${u}`, ev.target.value ? (ev.target.value as Role) : null)}
              >
                <option value="owner">Owner</option>
                <option value="editor">Editor</option>
                <option value="viewer">Viewer</option>
                <option value="">Link default ({LINK_LABEL[link]})</option>
              </select>
            </li>
          );
        })}
      </ul>
      {isOwner && (
        <form
          className="row"
          onSubmit={(ev) => {
            ev.preventDefault();
            add();
          }}
        >
          <label className="field">
            <input
              aria-label="Add a person by username"
              placeholder="Add someone by username"
              autoCapitalize="none"
              spellCheck={false}
              value={invite}
              onChange={(ev) => setInvite(ev.target.value)}
            />
          </label>
          <button className="btn sm" type="submit" disabled={!invite.trim()}>
            <UserPlus size={14} /> Add as editor
          </button>
        </form>
      )}
      <h3 className="section-title">This device</h3>
      <div className="kv">
        <span>Device id</span>
        <code>{e.me.device}</code>
        <span>Name</span>
        <code>{e.me.name}</code>
        <span>Signed in as</span>
        <code>{e.me.user}</code>
        <span>Workspace</span>
        <code>{e.me.ws}</code>
      </div>
      <button className="btn ghost" onClick={() => void signOutHere()} style={{ marginTop: 10 }}>
        <LogOut size={14} /> Sign out of this browser
      </button>
      <h3 className="section-title">Demo controls</h3>
      <button
        className="btn ghost danger"
        onClick={() => {
          if (confirm('Wipe the workspace log on the server and this device’s local state?'))
            void e.resetEverything().then((ok) => ok || alert('This server doesn’t allow resetting workspaces.'));
        }}
      >
        <Trash2 size={14} /> Reset demo workspace
      </button>
    </Drawer>
  );
}
