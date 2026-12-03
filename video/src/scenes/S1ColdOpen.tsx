import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Backdrop, Kicker, Kinetic, prog } from '../lib';
import { BODY, C, IN_OUT, MONO } from '../theme';

const BEFORE = 'Bitcoin · 90-day trend ';
const AFTER = 'for Q4';
const FULL = BEFORE + AFTER;

/** Macro shot: a real title field mid-edit. The caret is the protagonist. Then the network dies. */
export function S1ColdOpen() {
  const f = useCurrentFrame();
  // typing 62 → 112, caret walks back 6 characters 118 → 136
  const typed = Math.round(interpolate(f, [62, 112], [0, FULL.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  const back = Math.round(interpolate(f, [118, 136], [0, AFTER.length], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }));
  const caretAt = Math.max(0, typed - back);
  const text = FULL.slice(0, typed);
  const blink = f > 136 ? Math.floor(f / 14) % 2 === 0 : true;

  const field = prog(f, 48, 26);
  const cut = f >= 150; // the network drops
  const glitch = f >= 150 && f < 162;
  const jitter = glitch ? Math.sin(f * 12.9898) * 14 : 0;
  const zoom = interpolate(f, [48, 210], [1.0, 1.12], { extrapolateRight: 'clamp', easing: IN_OUT });

  const fieldEl = (dx = 0, tint?: string) => (
    <div
      style={{
        position: 'absolute',
        left: 960 - 560 + dx,
        top: 470,
        width: 1120,
        mixBlendMode: tint ? 'screen' : undefined,
        opacity: tint ? 0.65 : 1,
      }}
    >
      <div style={{ fontFamily: MONO, fontSize: 18, letterSpacing: '0.2em', color: tint ?? C.muted, marginBottom: 14 }}>
        TITLE
      </div>
      <div
        style={{
          height: 120,
          borderRadius: 22,
          border: `2px solid ${tint ?? (cut ? C.ember : C.lime)}`,
          background: 'rgba(10,10,9,0.8)',
          boxShadow: tint ? undefined : `0 0 60px ${cut ? C.ember : C.lime}33, inset 0 0 0 1px rgba(255,255,255,0.04)`,
          display: 'flex',
          alignItems: 'center',
          padding: '0 36px',
          fontFamily: BODY,
          fontSize: 54,
          fontWeight: 500,
          color: tint ?? C.ink,
          letterSpacing: '-0.01em',
          whiteSpace: 'pre',
        }}
      >
        {text.slice(0, caretAt)}
        <span
          style={{
            display: 'inline-block',
            width: 4,
            height: 62,
            background: tint ?? C.lime,
            opacity: blink ? 1 : 0,
            margin: '0 2px',
            borderRadius: 2,
          }}
        />
        {text.slice(caretAt)}
      </div>
    </div>
  );

  return (
    <AbsoluteFill>
      <Backdrop glow={cut ? 0.6 : 1} hue={cut ? C.ember : C.lime} />
      <div style={{ position: 'absolute', top: 250, width: '100%' }}>
        <Kinetic text="You were in the middle of something." start={6} size={76} out={150} />
      </div>
      <AbsoluteFill style={{ opacity: field, transform: `scale(${zoom}) translateY(${(1 - field) * 40}px)` }}>
        <div style={{ position: 'absolute', left: 400, top: 380, display: 'flex', gap: 18, alignItems: 'center' }}>
          <Kicker color={C.muted}>Editing widget · Bitcoin</Kicker>
        </div>
        {/* sync status, like the app's pill */}
        <div
          style={{
            position: 'absolute',
            right: 400,
            top: 372,
            padding: '10px 18px',
            borderRadius: 999,
            fontFamily: BODY,
            fontSize: 20,
            fontWeight: 600,
            color: cut ? C.ember : C.mint,
            background: cut ? 'rgba(255,138,61,0.12)' : 'rgba(79,209,181,0.12)',
            border: `1px solid ${cut ? C.ember : C.mint}66`,
            transform: `translateX(${jitter}px)`,
          }}
        >
          {cut ? `Offline · ${f > 175 ? 3 : 1} change${f > 175 ? 's' : ''} saved locally` : '● All changes synced'}
        </div>
        {glitch && fieldEl(-10, '#ff3b5c')}
        {glitch && fieldEl(10, '#2de2e6')}
        <div style={{ transform: `translateX(${jitter * 0.6}px)` }}>{fieldEl()}</div>
      </AbsoluteFill>
      <div style={{ position: 'absolute', bottom: 210, width: '100%' }}>
        <Kinetic text="Then the Wi-Fi dropped." start={160} size={64} color={C.ember} />
      </div>
    </AbsoluteFill>
  );
}
