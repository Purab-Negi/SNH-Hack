import type { SyncScene } from './SyncScene.ts';

/** Imperative handle so other parts of the UI (handoff, map mode) can drive the 3D scene. */
export const syncScene: { current: SyncScene | null } = { current: null };
