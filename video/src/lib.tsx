import React from 'react';
import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { BODY, C, DISPLAY, IN_OUT, MONO, OUT } from './theme';

/** 0 → 1 between `start` and `start + dur`, eased. */
export function prog(frame: number, start: number, dur: number, ease = OUT): number {
  return interpolate(frame, [start, start + dur], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp', easing: ease });
}
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

/** Graphite stage: slow lime aurora, dot grid, vignette. */
export function Backdrop({ glow = 1, hue = C.lime }: { glow?: number; hue?: string }) {
  const f = useCurrentFrame();
  const x = 50 + Math.sin(f / 90) * 12;
  const y = 40 + Math.cos(f / 120) * 10;
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      <AbsoluteFill
        style={{
          opacity: 0.55 * glow,
          background: `radial-gradient(ellipse 55% 45% at ${x}% ${y}%, ${hue}26, transparent 70%), radial-gradient(ellipse 40% 35% at ${100 - x}% ${100 - y}%, ${C.ember}14, transparent 70%)`,
        }}
      />
      <AbsoluteFill
        style={{
          opacity: 0.35,
          backgroundImage: 'radial-gradient(rgba(238,235,229,0.09) 1px, transparent 1.2px)',
          backgroundSize: '28px 28px',
          backgroundPosition: `${(f * 0.15) % 28}px ${(f * 0.1) % 28}px`,
          maskImage: 'radial-gradient(ellipse 75% 70% at 50% 50%, black 30%, transparent 100%)',
        }}
      />
    </AbsoluteFill>
  );
}

/** Film grain + vignette over everything: the difference between "screen recording" and "film". */
export function Grain() {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, opacity: 0.07, mixBlendMode: 'overlay' }}>
        <filter id="grain">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed={f % 12} stitchTiles="stitch" />
        </filter>
        <rect width="100%" height="100%" filter="url(#grain)" />
      </svg>
      <AbsoluteFill
        style={{ background: 'radial-gradient(ellipse 80% 75% at 50% 50%, transparent 55%, rgba(0,0,0,0.65) 100%)' }}
      />
    </AbsoluteFill>
  );
}

/** Words rise out of a blur, one after another, like they are being spoken. */
export function Kinetic({
  text,
  start = 0,
  size = 72,
  color = C.ink,
  weight = 600,
  stagger = 4,
  align = 'center',
  font = DISPLAY,
  accent,
  out,
  style,
}: {
  text: string;
  start?: number;
  size?: number;
  color?: string;
  weight?: number;
  stagger?: number;
  align?: 'center' | 'left';
  font?: string;
  /** Words (exact match) drawn in lime. */
  accent?: string[];
  /** Frame at which the line leaves. */
  out?: number;
  style?: React.CSSProperties;
}) {
  const f = useCurrentFrame();
  const words = text.split(' ');
  const leave = out === undefined ? 0 : prog(f, out, 14, IN_OUT);
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: align === 'center' ? 'center' : 'flex-start',
        gap: `0 ${size * 0.26}px`,
        fontFamily: font,
        fontSize: size,
        fontWeight: weight,
        letterSpacing: '-0.035em',
        lineHeight: 1.08,
        color,
        opacity: 1 - leave,
        transform: `translateY(${-leave * 24}px)`,
        filter: `blur(${leave * 8}px)`,
        ...style,
      }}
    >
      {words.map((w, i) => {
        const t = prog(f, start + i * stagger, 18);
        return (
          <span
            key={i}
            style={{
              display: 'inline-block',
              opacity: t,
              transform: `translateY(${(1 - t) * size * 0.5}px)`,
              filter: `blur(${(1 - t) * 10}px)`,
              color: accent?.includes(w) ? C.lime : undefined,
            }}
          >
            {w}
          </span>
        );
      })}
    </div>
  );
}

/** Small uppercase kicker used to label every shot. */
export function Kicker({
  children,
  color = C.lime,
  style,
}: {
  children: React.ReactNode;
  color?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      style={{
        fontFamily: MONO,
        fontSize: 18,
        letterSpacing: '0.22em',
        textTransform: 'uppercase',
        color,
        ...style,
      }}
    >
      {children}
    </div>
  );
}

/** A glass chip: LABEL value. */
export function Chip({
  label,
  value,
  color = C.lime,
  style,
  size = 1,
}: {
  label: string;
  value: string;
  color?: string;
  style?: React.CSSProperties;
  size?: number;
}) {
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 12 * size,
        padding: `${10 * size}px ${16 * size}px`,
        borderRadius: 14 * size,
        background: C.glass,
        border: `1px solid ${color}55`,
        boxShadow: `0 0 ${24 * size}px ${color}33, 0 10px 30px rgba(0,0,0,0.45)`,
        whiteSpace: 'nowrap',
        ...style,
      }}
    >
      <span style={{ fontFamily: MONO, fontSize: 13 * size, letterSpacing: '0.16em', color }}>{label}</span>
      <span style={{ fontFamily: BODY, fontSize: 20 * size, fontWeight: 600, color: C.ink }}>{value}</span>
    </div>
  );
}

/** Real screenshots, framed like hardware. */
export function Device({
  src,
  kind,
  width,
  style,
  screenStyle,
  children,
}: {
  src: string;
  kind: 'laptop' | 'tablet' | 'phone' | 'bare';
  width: number;
  style?: React.CSSProperties;
  screenStyle?: React.CSSProperties;
  children?: React.ReactNode;
}) {
  const bezel = kind === 'phone' ? 14 : kind === 'tablet' ? 18 : kind === 'laptop' ? 12 : 0;
  const radius = kind === 'phone' ? 54 : kind === 'tablet' ? 36 : kind === 'laptop' ? 18 : 16;
  return (
    <div
      style={{
        width,
        padding: bezel,
        borderRadius: radius,
        background: kind === 'bare' ? 'transparent' : 'linear-gradient(160deg, #2a2a27, #111110 60%, #1c1c1a)',
        boxShadow:
          kind === 'bare'
            ? '0 40px 120px rgba(0,0,0,0.7)'
            : `0 0 0 1px rgba(255,255,255,0.08), 0 50px 140px rgba(0,0,0,0.75), 0 0 80px ${C.lime}10`,
        ...style,
      }}
    >
      <div style={{ position: 'relative', borderRadius: radius - bezel / 1.5, overflow: 'hidden', ...screenStyle }}>
        <Img src={staticFile(`shots/${src}`)} style={{ width: '100%', display: 'block' }} />
        {/* glass reflection */}
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background:
              'linear-gradient(115deg, rgba(255,255,255,0.07) 0%, transparent 35%, transparent 70%, rgba(255,255,255,0.03) 100%)',
          }}
        />
        {children}
      </div>
    </div>
  );
}

/** Fade + slight scale in and out at the edges of a scene, so shots dissolve into each other. */
export function SceneFade({
  dur,
  children,
  inF = 14,
  outF = 14,
}: {
  dur: number;
  children: React.ReactNode;
  inF?: number;
  outF?: number;
}) {
  const f = useCurrentFrame();
  const a = prog(f, 0, inF, IN_OUT);
  const b = 1 - prog(f, dur - outF, outF, IN_OUT);
  return (
    <AbsoluteFill style={{ opacity: Math.min(a, b), transform: `scale(${mix(1.015, 1, a) * mix(0.985, 1, b)})` }}>
      {children}
    </AbsoluteFill>
  );
}

/** Caption block bottom-left: kicker + sentence. */
export function Caption({
  kicker,
  text,
  start,
  out,
  accent,
  maxWidth = 980,
}: {
  kicker: string;
  text: string;
  start: number;
  out?: number;
  accent?: string[];
  maxWidth?: number;
}) {
  const f = useCurrentFrame();
  const vis = prog(f, start, 16) * (out ? 1 - prog(f, out, 14) : 1);
  return (
    <div style={{ position: 'absolute', left: 120, bottom: 110, maxWidth }}>
      {/* scrim: captions stay legible over real UI */}
      <div
        style={{
          position: 'absolute',
          left: -220,
          right: -200,
          top: -120,
          bottom: -140,
          background: 'radial-gradient(ellipse 60% 60% at 35% 60%, rgba(8,8,7,0.85), transparent 75%)',
          opacity: vis,
          zIndex: -1,
        }}
      />
      <div style={{ opacity: prog(f, start, 12) * (out ? 1 - prog(f, out, 12) : 1) }}>
        <Kicker style={{ marginBottom: 16 }}>{kicker}</Kicker>
      </div>
      <Kinetic text={text} start={start + 4} size={52} align="left" accent={accent} out={out} />
    </div>
  );
}
