import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Backdrop, Kinetic, mix, prog } from '../lib';
import { BODY, C, DISPLAY, IN_OUT, MONO } from '../theme';

const LAYERS = [
  { name: 'System', who: 'the server', path: 'acl/ · conf/ · data/', what: 'roles · conflicts · live data', color: C.sky },
  { name: 'Session', who: 'this device', path: 'sess/tablet-1/…', what: 'step · selection · caret · scroll', color: C.mint },
  { name: 'Unsaved work', who: 'follows you', path: 'user/ava/…', what: 'drafts · wizard · what-if', color: C.ember },
  { name: 'Document', who: 'everyone', path: 'doc/ · w/', what: 'the dashboard itself', color: C.lime },
];

const PW = 1240;
const PH = 775;

/** The UI explodes into the four layers of state it is made of. */
export function S4Layers() {
  const f = useCurrentFrame();
  const tilt = prog(f, 40, 60, IN_OUT);
  const spread = prog(f, 90, 70, IN_OUT);
  const orbit = interpolate(f, [40, 450], [0, 14], { extrapolateRight: 'clamp' });
  const collapse = prog(f, 400, 40, IN_OUT);
  const sp = spread * (1 - collapse);
  return (
    <AbsoluteFill>
      <Backdrop />
      <div style={{ position: 'absolute', top: 70, width: '100%' }}>
        <Kinetic text="State isn’t one thing." start={8} size={60} out={200} />
      </div>
      <div style={{ position: 'absolute', top: 70, width: '100%' }}>
        {f >= 205 && (
          <Kinetic
            text="Four layers. Four owners. That’s what makes resuming possible."
            start={208}
            size={50}
            accent={['resuming']}
          />
        )}
      </div>

      <AbsoluteFill style={{ perspective: 2600, perspectiveOrigin: '50% 30%' }}>
        <div
          style={{
            position: 'absolute',
            left: 640 - PW / 2,
            top: 560 - PH / 2 - 190,
            width: PW,
            height: PH,
            transformStyle: 'preserve-3d',
            transform: `rotateX(${mix(0, 58, tilt)}deg) rotateZ(${mix(0, -34 + orbit, tilt)}deg) scale(${mix(0.95, 0.62, tilt)})`,
          }}
        >
          {LAYERS.map((l, i) => {
            const z = (i - 3) * 205 * sp; // document stays on top; others drop beneath
            const show = i === 3 ? 1 : prog(f, 100 + (3 - i) * 26, 30);
            const isDoc = i === 3;
            return (
              <div
                key={l.name}
                style={{
                  position: 'absolute',
                  inset: 0,
                  transform: `translateZ(${z}px)`,
                  borderRadius: 26,
                  overflow: 'hidden',
                  border: `2px solid ${l.color}${isDoc ? '88' : 'aa'}`,
                  background: isDoc ? '#0b0b0a' : `linear-gradient(135deg, ${l.color}2a, rgba(12,12,11,0.82) 55%)`,
                  boxShadow: `0 0 ${60 * sp}px ${l.color}44`,
                  opacity: isDoc ? 1 : show * sp + (1 - sp) * 0,
                }}
              >
                {isDoc && (
                  <Img
                    src={staticFile('shots/dashboard.png')}
                    style={{ width: '100%', display: 'block', opacity: mix(1, 0.9, sp) }}
                  />
                )}
                {!isDoc && (
                  <div
                    style={{
                      position: 'absolute',
                      inset: 0,
                      backgroundImage: `radial-gradient(${l.color}33 1.4px, transparent 1.6px)`,
                      backgroundSize: '34px 34px',
                    }}
                  />
                )}
                <div
                  style={{
                    position: 'absolute',
                    left: 46,
                    bottom: 40,
                    padding: '18px 26px',
                    borderRadius: 18,
                    background: 'rgba(8,8,7,0.82)',
                    border: `1px solid ${l.color}66`,
                    opacity: isDoc ? sp : 1,
                  }}
                >
                  <div
                    style={{
                      fontFamily: MONO,
                      fontSize: 22,
                      letterSpacing: '0.18em',
                      color: l.color,
                      textTransform: 'uppercase',
                    }}
                  >
                    {l.name} · {l.who}
                  </div>
                  <div
                    style={{
                      fontFamily: DISPLAY,
                      fontSize: 54,
                      fontWeight: 700,
                      color: C.ink,
                      marginTop: 6,
                      letterSpacing: '-0.02em',
                    }}
                  >
                    {l.path}
                  </div>
                  <div style={{ fontFamily: BODY, fontSize: 30, color: C.ink2, marginTop: 4 }}>{l.what}</div>
                </div>
              </div>
            );
          })}
        </div>
      </AbsoluteFill>

      {/* legend: the four layers, top to bottom */}
      <div style={{ position: 'absolute', left: 1260, top: 300, width: 560 }}>
        {[...LAYERS].reverse().map((l, k) => {
          const i = 3 - k;
          const t = i === 3 ? prog(f, 96, 24) : prog(f, 100 + (3 - i) * 26, 24);
          return (
            <div
              key={l.name}
              style={{
                display: 'flex',
                gap: 22,
                marginBottom: 34,
                opacity: t * (1 - collapse),
                transform: `translateX(${(1 - t) * 40}px)`,
              }}
            >
              <div style={{ width: 6, borderRadius: 3, background: l.color, boxShadow: `0 0 18px ${l.color}` }} />
              <div>
                <div
                  style={{ fontFamily: MONO, fontSize: 17, letterSpacing: '0.18em', color: l.color, textTransform: 'uppercase' }}
                >
                  {l.name} · {l.who}
                </div>
                <div
                  style={{
                    fontFamily: DISPLAY,
                    fontSize: 38,
                    fontWeight: 700,
                    color: C.ink,
                    letterSpacing: '-0.02em',
                    marginTop: 4,
                  }}
                >
                  {l.path}
                </div>
                <div style={{ fontFamily: BODY, fontSize: 24, color: C.ink2, marginTop: 2 }}>{l.what}</div>
              </div>
            </div>
          );
        })}
      </div>
    </AbsoluteFill>
  );
}
