/**
 * Cross-device handoff + view restoration.
 *
 * Restoration is *semantic*, not pixel-based: we remember which widget was at
 * the top of the viewport and which field had the caret, then reconstruct that
 * on whatever screen size the resuming device has.
 */
import { engine } from './sync/instance.ts';
import { stageLabel } from './model/dash.ts';

/** Session keys that make up "where I was". */
export const RESUME_KEYS = ['stage', 'selected', 'modal', 'focus', 'anchor', 'panel'] as const;

export interface Candidate {
  device: string;
  name: string;
  kind: string;
  at: number;
  online: boolean;
  summary: string;
}

export function describeSession(device: string): string {
  const g = <T>(k: string) => engine.get<T>(engine.sp(k, device));
  const parts: string[] = [stageLabel(g('stage'))];
  const sel = g<string>('selected');
  if (sel) parts.push(`editing “${engine.get<string>(`w/${sel}/title`) ?? sel}”`);
  if (g('modal') === 'add') parts.push('adding a widget');
  const focus = g<{ field: string }>('focus');
  if (focus?.field) {
    const f = focus.field.split('/').pop();
    if (f && !sel) parts.push(`typing in ${f}`);
  }
  return parts.join(' · ');
}

export function handoffCandidate(slackMs = 2000): Candidate | null {
  const myAt = engine.sess<number>('at') ?? 0;
  let best: Candidate | null = null;
  for (const k of engine.keys('sess/')) {
    if (!k.endsWith('/at')) continue;
    const device = k.split('/')[1];
    if (device === engine.me.device) continue;
    if (engine.get(engine.sp('user', device)) !== engine.me.user) continue;
    if (engine.get(`revoked/${device}`)) continue;
    const at = engine.get<number>(k) ?? 0;
    if (at <= myAt + slackMs || (best && at <= best.at)) continue;
    best = {
      device,
      at,
      name: engine.get<string>(engine.sp('name', device)) ?? device,
      kind: engine.get<string>(engine.sp('kind', device)) ?? 'laptop',
      online: engine.isOnline(device),
      summary: describeSession(device),
    };
  }
  return best;
}

export type SessionSnapshot = Record<string, unknown>;

export function snapshotSession(device = engine.me.device): SessionSnapshot {
  const out: SessionSnapshot = {};
  for (const k of RESUME_KEYS) out[k] = engine.get(engine.sp(k, device)) ?? null;
  return out;
}

export function applySession(s: SessionSnapshot): void {
  for (const k of RESUME_KEYS) engine.setSess(k, s[k] ?? null, { activity: false });
  engine.touch();
}

export function adopt(device: string): SessionSnapshot {
  const prev = snapshotSession();
  applySession(snapshotSession(device));
  engine.setSess('resumedFrom', { device, at: Date.now() }, { activity: false });
  return prev;
}

// ---------- view capture ----------
const TOPBAR = 120;
let capturing = true;
let anchorTimer: ReturnType<typeof setTimeout> | null = null;
let focusTimer: ReturnType<typeof setTimeout> | null = null;

function captureFocus(el: Element | null): void {
  if (!capturing) return;
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
  const field = el.dataset.sync;
  if (!field) return;
  let start: number | null = null;
  let end: number | null = null;
  try {
    start = el.selectionStart;
    end = el.selectionEnd;
  } catch {
    /* number inputs have no selection */
  }
  if (focusTimer) clearTimeout(focusTimer);
  focusTimer = setTimeout(() => engine.setSess('focus', { field, start, end }, { activity: false }), 120);
}

function captureAnchor(): void {
  if (!capturing) return;
  if (anchorTimer) clearTimeout(anchorTimer);
  anchorTimer = setTimeout(() => {
    const els = document.querySelectorAll<HTMLElement>('[data-anchor]');
    for (const el of els) {
      const r = el.getBoundingClientRect();
      if (r.bottom > TOPBAR) {
        engine.setSess('anchor', { id: el.dataset.anchor, offset: Math.round(r.top) }, { activity: false });
        return;
      }
    }
  }, 250);
}

let captureInstalled = false;
export function installCapture(): void {
  if (captureInstalled) return;
  captureInstalled = true;
  document.addEventListener('focusin', (e) => captureFocus(e.target as Element));
  for (const ev of ['keyup', 'mouseup', 'input', 'select'] as const) {
    document.addEventListener(ev, () => captureFocus(document.activeElement));
  }
  window.addEventListener('scroll', captureAnchor, { passive: true });
}

/** Rebuild scroll position and caret from session state, on any screen size. */
export function restoreView(flash = true): void {
  capturing = false;
  const anchor = engine.sess<{ id: string; offset: number }>('anchor');
  if (anchor?.id) {
    const el = document.querySelector<HTMLElement>(`[data-anchor="${CSS.escape(anchor.id)}"]`);
    if (el) window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - Math.max(anchor.offset, TOPBAR) });
  }
  const focus = engine.sess<{ field: string; start: number | null; end: number | null }>('focus');
  if (focus?.field) {
    const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(`[data-sync="${CSS.escape(focus.field)}"]`);
    if (el && !el.disabled) {
      el.focus({ preventScroll: !!anchor?.id });
      try {
        if (focus.start != null) el.setSelectionRange(focus.start, focus.end ?? focus.start);
      } catch {
        /* not a text input */
      }
      if (flash) {
        el.classList.add('restored');
        setTimeout(() => el.classList.remove('restored'), 1600);
      }
    }
  }
  setTimeout(() => (capturing = true), 400);
}

export function timeAgo(ms: number): string {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.round(h / 24)}d ago`;
}

export function openDevice(opts: { name: string; kind: string; user?: string }): void {
  const id = `${opts.kind}-${Math.random().toString(36).slice(2, 6)}`;
  const u = new URL(location.href);
  u.search = '';
  u.searchParams.set('ws', engine.me.ws);
  u.searchParams.set('device', id);
  u.searchParams.set('name', opts.name);
  u.searchParams.set('kind', opts.kind);
  u.searchParams.set('user', opts.user ?? engine.me.user);
  const size =
    opts.kind === 'phone' ? 'width=420,height=860' : opts.kind === 'tablet' ? 'width=860,height=1060' : 'width=1280,height=860';
  window.open(u.toString(), id, size);
}
