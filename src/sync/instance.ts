import { useSyncExternalStore } from 'react';
import { Engine } from './engine.ts';
import { account, deviceKey } from './account.ts';

/**
 * Device identity. In real use a device is a browser profile (id kept in localStorage, one per
 * account). For demos, ?device=&name=&kind= lets one machine act as several devices, each with
 * its own isolated IndexedDB. The user is always the signed-in account.
 */
function identity() {
  const q = new URLSearchParams(location.search);
  const clean = (s: string) => s.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
  const ua = navigator.userAgent;
  const guessKind = /iPad|Tablet/i.test(ua) ? 'tablet' : /Mobi|iPhone|Android/i.test(ua) ? 'phone' : 'laptop';

  const { user } = account();
  let device = q.get('device');
  if (!device) {
    device = localStorage.getItem(deviceKey(user));
    if (!device) {
      device = `${guessKind}-${Math.random().toString(36).slice(2, 7)}`;
      localStorage.setItem(deviceKey(user), device);
    }
  }
  const kind = q.get('kind') ?? guessKind;
  const name = q.get('name') ?? kind.charAt(0).toUpperCase() + kind.slice(1);
  return { ws: clean(q.get('ws') ?? 'demo') || 'demo', device: clean(device), kind, name, user };
}

export const engine = new Engine(identity());

/** Re-render on every state change (the whole UI is a function of synced state). */
export function useEngine(): Engine {
  useSyncExternalStore(engine.subscribe, engine.getVersion);
  return engine;
}
