import { engine } from '../sync/instance.ts';

/** The first-run tour is shown once per account per browser (and never in the extra demo windows it opens). */
const key = () => `continuum.tour.${engine.me.user}`;

export function tourWanted(): boolean {
  try {
    return !localStorage.getItem(key()) && !new URLSearchParams(location.search).has('device');
  } catch {
    return false;
  }
}

export function markTourSeen(): void {
  try {
    localStorage.setItem(key(), String(Date.now()));
  } catch {
    /* ignore */
  }
}
