/**
 * Cross-device undo / redo.
 *
 * The undo stack is operational state too, so it lives in the person's synced
 * USER layer (user/<u>/hist/<id>) instead of in memory. Undo on the tablet what
 * you did on the laptop, or after a crash.
 *
 *  • typing into one field within 1.5 s collapses into a single entry
 *  • multi-field actions ("Apply", "Add widget", "Restore version") are one entry
 *  • undo checks for drift: if someone else changed the value since, you're asked first
 */
import { deepEqual } from '../../shared/protocol.ts';
import { engine } from './instance.ts';
import { labelForPath } from '../model/dash.ts';

interface Change {
  path: string;
  before: unknown;
  after: unknown;
}

export interface HistEntry {
  id: string;
  label: string;
  changes: Change[];
  state: 'done' | 'undone';
  device: string;
  deviceName: string;
  at: number;
}

const LIMIT = 60;
const COALESCE_MS = 1500;
let group: HistEntry | null = null;

const prefix = () => engine.up('hist/');
const newId = () => `${Date.now().toString(36).padStart(9, '0')}${engine.tabId}${Math.random().toString(36).slice(2, 4)}`;

function entries(): HistEntry[] {
  return engine
    .keys(prefix())
    .map((k) => engine.get<HistEntry>(k))
    .filter((e): e is HistEntry => !!e)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

function save(e: HistEntry): void {
  engine.set(prefix() + e.id, e, { activity: false });
}

function drop(e: HistEntry): void {
  engine.set(prefix() + e.id, null, { activity: false });
}

function record(path: string, before: unknown, after: unknown): void {
  if (group) {
    const c = group.changes.find((x) => x.path === path);
    if (c) c.after = after;
    else group.changes.push({ path, before, after });
    return;
  }
  const all = entries();
  // A new edit makes the redo branch unreachable.
  for (const e of all) if (e.state === 'undone') drop(e);
  const done = all.filter((e) => e.state === 'done');
  const top = done[done.length - 1];
  if (
    top &&
    top.device === engine.me.device &&
    top.changes.length === 1 &&
    top.changes[0].path === path &&
    Date.now() - top.at < COALESCE_MS
  ) {
    save({ ...top, changes: [{ ...top.changes[0], after }], at: Date.now() });
    return;
  }
  save({
    id: newId(),
    label: labelForPath(engine, path),
    changes: [{ path, before, after }],
    state: 'done',
    device: engine.me.device,
    deviceName: engine.me.name,
    at: Date.now(),
  });
  for (const e of done.slice(0, Math.max(0, done.length + 1 - LIMIT))) drop(e);
}

export function installHistory(): () => void {
  return engine.onLocalWrite((path, before, after, opts) => {
    if (opts.history === false) return;
    record(path, before, after);
  });
}

/** Run several edits as one undoable step. */
export function historyGroup(label: string, fn: () => void): void {
  if (group) return fn();
  group = {
    id: newId(),
    label,
    changes: [],
    state: 'done',
    device: engine.me.device,
    deviceName: engine.me.name,
    at: Date.now(),
  };
  const g = group;
  try {
    fn();
  } finally {
    group = null;
  }
  if (!g.changes.length) return;
  for (const e of entries()) if (e.state === 'undone') drop(e);
  save({ ...g, at: Date.now() });
}

export function peekUndo(): HistEntry | undefined {
  const done = entries().filter((e) => e.state === 'done');
  return done[done.length - 1];
}

export function peekRedo(): HistEntry | undefined {
  return entries().find((e) => e.state === 'undone');
}

export interface UndoResult {
  entry?: HistEntry;
  /** Someone else changed these values since; nothing was applied. */
  drift?: { path: string; by: string }[];
}

function driftOf(e: HistEntry, expect: 'after' | 'before'): UndoResult['drift'] {
  const out: { path: string; by: string }[] = [];
  for (const c of e.changes) {
    if (!deepEqual(engine.get(c.path) ?? null, c[expect] ?? null)) {
      const r = engine.reg(c.path);
      out.push({ path: c.path, by: r ? (engine.get<string>(engine.sp('name', r.device)) ?? r.device) : 'someone' });
    }
  }
  return out.length ? out : undefined;
}

export function undo(force = false): UndoResult {
  const e = peekUndo();
  if (!e) return {};
  const drift = force ? undefined : driftOf(e, 'after');
  if (drift) return { entry: e, drift };
  for (const c of [...e.changes].reverse()) engine.set(c.path, c.before, { history: false });
  save({ ...e, state: 'undone' });
  return { entry: e };
}

export function redo(force = false): UndoResult {
  const e = peekRedo();
  if (!e) return {};
  const drift = force ? undefined : driftOf(e, 'before');
  if (drift) return { entry: e, drift };
  for (const c of e.changes) engine.set(c.path, c.after, { history: false });
  save({ ...e, state: 'done' });
  return { entry: e };
}
