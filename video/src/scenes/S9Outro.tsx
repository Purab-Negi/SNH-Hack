import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Backdrop, Device, Kicker, mix, prog } from '../lib';
import { BODY, C, DISPLAY, IN_OUT } from '../theme';

const LINES = ['Close the laptop.', 'Open the phone.', 'Keep going.'];

export function S9Outro() {
  const f = useCurrentFrame();
  const phone = prog(f, 0, 40);
  const swing = interpolate(f, [0, 200], [-14, -4], { extrapolateRight: 'clamp', easing: IN_OUT });
  const end = prog(f, 196, 36, IN_OUT);
  const black = prog(f, 318, 22);
  return (
    <AbsoluteFill>
      <Backdrop glow={1.2} />
      <AbsoluteFill style={{ opacity: 1 - end }}>
        <div
          style={{
            position: 'absolute',
            right: 230,
            top: 90,
            perspective: 1600,
            opacity: phone,
            transform: `translateY(${(1 - phone) * 80}px)`,
          }}
        >
          <div style={{ transform: `rotateY(${swing}deg) rotateZ(2deg)` }}>
            <Device src="phone.png" kind="phone" width={410} />
          </div>
        </div>
        <div style={{ position: 'absolute', left: 150, top: 300 }}>
          {LINES.map((l, i) => {
            const t = prog(f, 20 + i * 34, 24);
            return (
              <div
                key={l}
                style={{
                  fontFamily: DISPLAY,
                  fontSize: 104,
                  fontWeight: 700,
                  letterSpacing: '-0.045em',
                  lineHeight: 1.12,
                  color: i === 2 ? C.lime : C.ink,
                  opacity: t,
                  transform: `translateX(${(1 - t) * -50}px)`,
                  filter: `blur(${(1 - t) * 10}px)`,
                  textShadow: i === 2 ? `0 0 60px ${C.lime}66` : undefined,
                }}
              >
                {l}
              </div>
            );
          })}
        </div>
      </AbsoluteFill>

      {/* end card */}
      <AbsoluteFill
        style={{
          opacity: end,
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          gap: 26,
          transform: `scale(${mix(0.96, 1, end)})`,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 22 }}>
          <svg width={86} height={86} viewBox="0 0 32 32" style={{ filter: `drop-shadow(0 0 24px ${C.lime}aa)` }}>
            <rect width="32" height="32" rx="9" fill={C.lime} />
            <path d="M9 16a7 7 0 1 1 7 7" stroke="#0f1206" strokeWidth="3" fill="none" strokeLinecap="round" />
            <circle cx="16" cy="23" r="2.5" fill="#0f1206" />
          </svg>
          <div style={{ fontFamily: DISPLAY, fontSize: 96, fontWeight: 700, color: C.ink, letterSpacing: '-0.04em' }}>
            Continuum
          </div>
        </div>
        <div style={{ fontFamily: BODY, fontSize: 34, color: C.ink2 }}>Websites that resume themselves.</div>
        <div style={{ display: 'flex', gap: 40, marginTop: 30 }}>
          <Link label="Live demo" value="continuum-ew2n.onrender.com" />
          <Link label="Source" value="github.com/Purab-Negi/SNH-Hack" />
        </div>
        <Kicker color={C.muted} style={{ marginTop: 26, fontSize: 15 }}>
          SNH’26 · Web Development · SNH-WD-01
        </Kicker>
      </AbsoluteFill>
      <AbsoluteFill style={{ background: '#000', opacity: black }} />
    </AbsoluteFill>
  );
}

function Link({ label, value }: { label: string; value: string }) {
  return (
    <div
      style={{ padding: '18px 26px', borderRadius: 18, border: `1px solid ${C.lime}55`, background: 'rgba(200,241,105,0.06)' }}
    >
      <Kicker style={{ fontSize: 14, marginBottom: 6 }}>{label}</Kicker>
      <div style={{ fontFamily: BODY, fontSize: 30, fontWeight: 600, color: C.ink }}>{value}</div>
    </div>
  );
}
