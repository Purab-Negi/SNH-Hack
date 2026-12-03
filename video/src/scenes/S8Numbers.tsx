import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Backdrop, Kicker, Kinetic, prog } from '../lib';
import { BODY, C, DISPLAY, MONO } from '../theme';

const STATS = [
  { to: 200, fmt: (v: number) => `${Math.round(v)}`, label: 'devices in one workspace' },
  { to: 38, fmt: (v: number) => `${Math.round(v)} ms`, label: 'p95 sync latency' },
  { to: 146, fmt: (v: number) => `${Math.round(v)}k`, label: 'deliveries per second' },
  { to: 43, fmt: (v: number) => `${Math.round(v)}`, label: 'automated tests' },
];
const ALSO = [
  'log compaction −73%',
  'scrypt passwords',
  'HttpOnly sessions',
  'CSP',
  'SSRF guard',
  'clock-skew guard',
  'CI on every push',
];

/** Measured, not promised. */
export function S8Numbers() {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill>
      <Backdrop glow={0.8} />
      <div style={{ position: 'absolute', top: 120, width: '100%' }}>
        <Kinetic text="Measured, not promised." start={4} size={64} accent={['Measured,']} />
      </div>
      <div
        style={{
          position: 'absolute',
          top: 330,
          left: 140,
          right: 140,
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          gap: 40,
        }}
      >
        {STATS.map((s, i) => {
          const t = prog(f, 24 + i * 10, 50);
          const v = interpolate(t, [0, 1], [0, s.to]);
          return (
            <div key={s.label} style={{ opacity: prog(f, 20 + i * 10, 14), transform: `translateY(${(1 - t) * 30}px)` }}>
              <div
                style={{
                  fontFamily: DISPLAY,
                  fontSize: 132,
                  fontWeight: 700,
                  color: C.lime,
                  letterSpacing: '-0.05em',
                  lineHeight: 1,
                  textShadow: `0 0 50px ${C.lime}55`,
                }}
              >
                {s.fmt(v)}
              </div>
              <div style={{ height: 2, width: `${t * 100}%`, background: `${C.lime}66`, margin: '20px 0 16px' }} />
              <div style={{ fontFamily: BODY, fontSize: 28, color: C.ink2 }}>{s.label}</div>
            </div>
          );
        })}
      </div>
      <div style={{ position: 'absolute', top: 720, left: 140, right: 140, display: 'flex', flexWrap: 'wrap', gap: 14 }}>
        {ALSO.map((a, i) => (
          <div
            key={a}
            style={{
              opacity: prog(f, 120 + i * 6, 14),
              padding: '10px 18px',
              borderRadius: 999,
              border: `1px solid ${C.line2}`,
              background: 'rgba(238,235,229,0.04)',
              fontFamily: MONO,
              fontSize: 20,
              color: C.ink2,
            }}
          >
            {a}
          </div>
        ))}
      </div>
      <div style={{ position: 'absolute', bottom: 90, left: 140, opacity: prog(f, 170, 20) }}>
        <Kicker color={C.muted} style={{ fontSize: 15 }}>
          npm run bench · 200 signed-in devices · server and clients in one process on a 2017 laptop
        </Kicker>
      </div>
    </AbsoluteFill>
  );
}
