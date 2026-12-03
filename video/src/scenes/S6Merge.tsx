import { AbsoluteFill, Img, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Backdrop, Caption, Chip, Kicker, Kinetic, mix, prog } from '../lib';
import { C, IN_OUT, MONO } from '../theme';

const SIZE = 54;
const CW = SIZE * 0.6; // JetBrains Mono advance
const RESULT = 'Weekly Market & Product Pulse — India';
const X0 = 960 - (RESULT.length * CW) / 2;
const BASE = 'Market & Product Pulse';
const BASE_AT = 7; // where the base sits inside the result

/** Two devices edited the same title while one was offline. Watch the merge happen. */
export function S6Merge() {
  const f = useCurrentFrame();
  const rows = prog(f, 10, 30);
  const merge = prog(f, 120, 60, IN_OUT);
  const done = prog(f, 186, 16);
  const part2 = prog(f, 250, 24);
  const shot = prog(f, 345, 40, IN_OUT);
  const kb = interpolate(f, [345, 480], [1, 1.32], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });

  const text = (s: string, from: number, y: number, color: string, opacity = 1) => (
    <div
      style={{
        position: 'absolute',
        left: X0 + from * CW,
        top: y,
        fontFamily: MONO,
        fontSize: SIZE,
        color,
        whiteSpace: 'pre',
        opacity,
      }}
    >
      {s}
    </div>
  );

  return (
    <AbsoluteFill>
      <Backdrop />
      <AbsoluteFill style={{ opacity: 1 - shot }}>
        <div style={{ position: 'absolute', top: 80, width: '100%' }}>
          <Kinetic text="Same title. Two devices. One was offline." start={2} size={54} out={240} />
        </div>
        <AbsoluteFill style={{ opacity: 1 - part2 }}>
          {/* labels */}
          <div style={{ position: 'absolute', left: 120, top: mix(330, 450, merge) + 18, opacity: rows * (1 - merge) }}>
            <Kicker color={C.lime}>Tablet</Kicker>
          </div>
          <div style={{ position: 'absolute', left: 120, top: 468, opacity: rows }}>
            <Kicker color={done > 0 ? C.mint : C.muted}>{done > 0 ? 'Result' : 'Base'}</Kicker>
          </div>
          <div style={{ position: 'absolute', left: 120, top: mix(570, 450, merge) + 18, opacity: rows * (1 - merge) }}>
            <Kicker color={C.ember}>Laptop</Kicker>
          </div>

          {/* base */}
          {text(BASE, BASE_AT, 450, done > 0 ? C.ink : C.muted, rows)}
          {/* tablet row: its copy of the base fades, its insertion drops into place */}
          {text(BASE, BASE_AT, mix(330, 450, merge), C.ink2, rows * (1 - merge))}
          {text('Weekly ', 0, mix(330, 450, merge), C.lime, rows)}
          {/* laptop row */}
          {text(BASE, BASE_AT, mix(570, 450, merge), C.ink2, rows * (1 - merge))}
          {text(' — India', BASE_AT + BASE.length, mix(570, 450, merge), C.ember, rows)}

          <div
            style={{
              position: 'absolute',
              top: 560,
              width: '100%',
              display: 'flex',
              justifyContent: 'center',
              opacity: done,
              transform: `scale(${mix(0.8, 1, done)})`,
            }}
          >
            <Chip label="AUTO-MERGED" value="both edits kept" color={C.mint} size={1.3} />
          </div>
          {f >= 200 && f < 250 && (
            <div style={{ position: 'absolute', top: 700, width: '100%' }}>
              <Kinetic text="Different words? Both survive." start={196} size={44} color={C.ink2} />
            </div>
          )}
        </AbsoluteFill>

        {/* a real clash */}
        <AbsoluteFill
          style={{
            opacity: part2 * (1 - shot),
            alignItems: 'center',
            justifyContent: 'center',
            flexDirection: 'column',
            gap: 40,
          }}
        >
          <Kicker color={C.muted}>“Ethereum” · width</Kicker>
          <div style={{ display: 'flex', gap: 60, alignItems: 'center' }}>
            <div style={{ transform: `translateY(${(1 - prog(f, 258, 20)) * 30}px)`, opacity: prog(f, 258, 20) }}>
              <Chip label="TABLET · IN EFFECT" value="full width" color={C.lime} size={1.5} />
            </div>
            <div style={{ fontFamily: MONO, fontSize: 40, color: C.muted }}>vs</div>
            <div style={{ transform: `translateY(${(1 - prog(f, 270, 20)) * 30}px)`, opacity: prog(f, 270, 20) }}>
              <Chip label="LAPTOP · KEPT FOR REVIEW" value="half width" color={C.ember} size={1.5} />
            </div>
          </div>
        </AbsoluteFill>
        {f >= 280 && f < 345 && (
          <Caption
            kicker="A real clash"
            text="Newest wins. The other is kept. Never silently lost."
            start={282}
            out={336}
            accent={['Never']}
          />
        )}
      </AbsoluteFill>

      {/* the conflict centre, for real */}
      <AbsoluteFill style={{ opacity: shot, perspective: 2000 }}>
        <div
          style={{
            position: 'absolute',
            left: 160,
            top: 90,
            width: 1600,
            borderRadius: 22,
            overflow: 'hidden',
            boxShadow: `0 60px 160px rgba(0,0,0,0.75), 0 0 0 1px ${C.line2}`,
            transformOrigin: '86% 40%',
            transform: `rotateX(${mix(14, 0, shot)}deg) scale(${kb})`,
          }}
        >
          <Img src={staticFile('shots/conflicts.png')} style={{ width: '100%', display: 'block' }} />
        </div>
        {f >= 360 && <Caption kicker="Conflict centre" text="Every clash, reviewable. Restore, keep, or undo." start={362} />}
      </AbsoluteFill>
    </AbsoluteFill>
  );
}
