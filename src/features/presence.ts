/** Live presence: which online devices have a widget open, and which field they're typing in. */
import { engine } from '../sync/instance.ts';

export interface Peer {
  device: string;
  name: string;
  user: string;
  kind: string;
  field?: string;
  mine: boolean;
}

/** Other *online* devices that currently have this widget open, and the field they're in. */
export function peersOn(widgetId: string): Peer[] {
  const out: Peer[] = [];
  for (const p of engine.presence) {
    if (p.device === engine.me.device) continue;
    if (engine.get(engine.sp('selected', p.device)) !== widgetId) continue;
    const focus = engine.get<{ field: string }>(engine.sp('focus', p.device))?.field ?? '';
    const m = /(?:draft|w)\/([^/]+)\/([^/]+)$/.exec(focus);
    out.push({
      device: p.device,
      name: p.name,
      user: p.user,
      kind: p.kind,
      field: m && m[1] === widgetId ? m[2] : undefined,
      mine: p.user === engine.me.user,
    });
  }
  return out;
}
