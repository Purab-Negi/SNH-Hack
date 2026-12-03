import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Backdrop, Kicker, Kinetic, prog } from '../lib';
import { C, DISPLAY } from '../theme';

/** The mark draws itself; the name lands; the thread is born. */
export function S2Title() {
  const f = useCurrentFrame();
  const box = prog(f, 4, 22);
  const arc = prog(f, 14, 30);
  const dot = prog(f, 36, 14);
  const word = 'Continuum';
  const thread = prog(f, 30, 50);
  const spacing = interpolate(f, [24, 80], [0.3, -0.04], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const arcLen = 40;
  return (
    <AbsoluteFill>
      <Backdrop glow={1.3} />
      {/* the thread: one continuous line of work */}
      <div
        style={{
          position: 'absolute',
          top: 540,
          left: 0,
          height: 2,
          width: `${thread * 100}%`,
          background: `linear-gradient(90deg, transparent, ${C.lime}aa 40%, ${C.lime})`,
          boxShadow: `0 0 18px ${C.lime}`,
          opacity: 0.45,
        }}
      />
      <AbsoluteFill style={{ alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 34 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 34 }}>
          <svg width={150} height={150} viewBox="0 0 32 32" style={{ filter: `drop-shadow(0 0 ${30 * box}px ${C.lime}aa)` }}>
            <rect
              width="32"
              height="32"
              rx="9"
              fill={C.lime}
              style={{ transformOrigin: '16px 16px', transform: `scale(${box})` }}
            />
            <path
              d="M9 16a7 7 0 1 1 7 7"
              stroke="#0f1206"
              strokeWidth="3"
              fill="none"
              strokeLinecap="round"
              strokeDasharray={arcLen}
              strokeDashoffset={arcLen * (1 - arc)}
            />
            <circle cx="16" cy="23" r={2.5 * dot} fill="#0f1206" />
          </svg>
          <div
            style={{
              fontFamily: DISPLAY,
              fontWeight: 700,
              fontSize: 150,
              color: C.ink,
              letterSpacing: `${spacing}em`,
              display: 'flex',
            }}
          >
            {word.split('').map((ch, i) => {
              const t = prog(f, 22 + i * 3, 20);
              return (
                <span
                  key={i}
                  style={{ opacity: t, transform: `translateY(${(1 - t) * 40}px)`, filter: `blur(${(1 - t) * 8}px)` }}
                >
                  {ch}
                </span>
              );
            })}
          </div>
        </div>
        <Kinetic text="Websites that resume themselves." start={64} size={54} color={C.ink2} weight={500} accent={['resume']} />
        <div style={{ opacity: prog(f, 92, 16), marginTop: 10 }}>
          <Kicker color={C.muted}>SNH’26 · Web Development · SNH-WD-01 StateSync Web</Kicker>
        </div>
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
