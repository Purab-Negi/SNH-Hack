/** Shareable view links: navigation state (stage, selection, scroll anchor) encoded in the URL hash. */
import { engine } from '../sync/instance.ts';
import { stageLabel } from '../model/dash.ts';

export interface SharedView {
  stage?: string;
  selected?: string | null;
  anchor?: unknown;
  from: string;
}

// URL-safe base64 of UTF-8 JSON (no deprecated escape/unescape).
function encode(v: SharedView): string {
  const bytes = new TextEncoder().encode(JSON.stringify(v));
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(s: string): SharedView {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)))) as SharedView;
}

export function shareLink(): string {
  const view: SharedView = {
    stage: engine.sess<string>('stage'),
    selected: engine.sess<string>('selected') ?? null,
    anchor: engine.sess('anchor'),
    from: engine.me.name,
  };
  return `${location.origin}${location.pathname}?ws=${encodeURIComponent(engine.me.ws)}#view=${encode(view)}`;
}

/** If the page was opened from a shared link, apply that view and return who shared it. */
export function consumeSharedView(): SharedView | null {
  const m = /#view=([A-Za-z0-9+/_-]+)/.exec(location.hash);
  if (!m) return null;
  history.replaceState(null, '', location.pathname + location.search);
  try {
    const v = decode(m[1]);
    if (typeof v.stage === 'string') engine.setSess('stage', v.stage);
    engine.setSess('selected', typeof v.selected === 'string' ? v.selected : null);
    if (v.anchor) engine.setSess('anchor', v.anchor, { activity: false });
    engine.setSess('modal', null);
    return v;
  } catch {
    return null;
  }
}

export function describeView(v: SharedView): string {
  const sel = v.selected ? ` · “${engine.get<string>(`w/${v.selected}/title`) ?? v.selected}”` : '';
  return `${stageLabel(v.stage)}${sel}`;
}
