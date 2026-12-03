import { Easing } from 'remotion';
import { loadFont as loadDisplay } from '@remotion/google-fonts/SpaceGrotesk';
import { loadFont as loadBody } from '@remotion/google-fonts/Inter';
import { loadFont as loadMono } from '@remotion/google-fonts/JetBrainsMono';

// The app's own type system.
export const DISPLAY = loadDisplay('normal', { weights: ['500', '600', '700'], subsets: ['latin'] }).fontFamily;
export const BODY = loadBody('normal', { weights: ['400', '500', '600', '700'], subsets: ['latin'] }).fontFamily;
export const MONO = loadMono('normal', { weights: ['400', '500'], subsets: ['latin'] }).fontFamily;

// The app's own palette: graphite with one signal colour.
export const C = {
  bg: '#0b0b0a',
  ink: '#eeebe5',
  ink2: '#c9c5bc',
  muted: '#8e8a82',
  lime: '#c8f169',
  limeDeep: '#a6dc3f',
  ember: '#ff8a3d',
  mint: '#4fd1b5',
  sky: '#7cc4e8',
  glass: 'rgba(20,20,18,0.78)',
  line: 'rgba(238,235,229,0.12)',
  line2: 'rgba(238,235,229,0.22)',
};

export const FPS = 30;
export const W = 1920;
export const H = 1080;

/** Expo-out: fast arrival, long graceful settle. Every move in the film uses it or its inverse. */
export const OUT = Easing.bezier(0.16, 1, 0.3, 1);
export const IN_OUT = Easing.bezier(0.65, 0, 0.35, 1);
