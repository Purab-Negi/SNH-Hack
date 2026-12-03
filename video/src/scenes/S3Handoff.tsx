import { AbsoluteFill, interpolate, useCurrentFrame } from 'remotion';
import { Backdrop, Caption, Chip, Device, Kicker, Kinetic, mix, prog } from '../lib';
import { C, IN_OUT } from '../theme';

const TAB = { left: 1250, top: 200, width: 520 }; // tablet frame on the stage
const TAB_C = { x: TAB.left + TAB.width / 2, y: TAB.top + 327 };
const FOCUS = { x: 1330, y: 540 }; // where the tablet ends up: right of the captions
const ORB = { x: 960, y: 175 };

const STATE: [string, string][] = [
  ['STEP', 'Build dashboard'],
  ['SELECTED', 'Bitcoin'],
  ['DRAFT', '“90-day trend for Q4”'],
  ['CARET', 'after “trend ”'],
  ['PANEL', 'Editor → bottom sheet'],
];

/** The core promise: the tablet opens exactly where the (now offline) laptop was. */
export function S3Handoff() {
  const f = useCurrentFrame();
  const enter = prog(f, 0, 40);
  const orb = prog(f, 56, 24);
  const lit = interpolate(f, [130, 240], [0.12, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const flash = interpolate(f, [236, 244, 270], [0, 1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  const push = prog(f, 250, 70, IN_OUT);
  const s = 1 + push * 0.6;
  const tx = (FOCUS.x - TAB_C.x) * push;
  const ty = (FOCUS.y - TAB_C.y) * push;

  // highlight rings on the tablet screenshot (percent of the screen)
  const ringA = prog(f, 300, 18) * (1 - prog(f, 392, 14));
  const ringB = prog(f, 404, 18);

  return (
    <AbsoluteFill>
      <Backdrop />
      <AbsoluteFill
        style={{ transformOrigin: `${TAB_C.x}px ${TAB_C.y}px`, transform: `translate(${tx}px, ${ty}px) scale(${s})` }}
      >
        {/* laptop, offline */}
        <div
          style={{
            position: 'absolute',
            left: 110,
            top: 250,
            perspective: 1800,
            opacity: enter * (1 - push),
            transform: `translateX(${(1 - enter) * -120}px)`,
          }}
        >
          <div style={{ transform: 'rotateY(16deg) rotateX(2deg)', transformOrigin: 'left center' }}>
            <Device src="offline.png" kind="laptop" width={900} screenStyle={{ filter: 'saturate(0.85)' }}>
              <div style={{ position: 'absolute', inset: 0, background: `${C.ember}10` }} />
            </Device>
          </div>
          <div style={{ position: 'absolute', left: 40, top: -58 }}>
            <Chip label="LAPTOP A" value="offline · 3 queued" color={C.ember} />
          </div>
        </div>

        {/* the sync server already holds everything synced before the Wi-Fi dropped */}
        <div
          style={{
            position: 'absolute',
            left: ORB.x - 70,
            top: ORB.y - 70,
            width: 140,
            height: 140,
            opacity: orb * (1 - push),
            transform: `scale(${mix(0.6, 1, orb)})`,
          }}
        >
          <div
            style={{
              width: 140,
              height: 140,
              borderRadius: '50%',
              background: `radial-gradient(circle at 40% 35%, #f4ffd6, ${C.lime} 35%, ${C.limeDeep} 60%, transparent 72%)`,
              boxShadow: `0 0 90px ${C.lime}99`,
            }}
          />
          <div style={{ position: 'absolute', top: 150, left: -80, width: 300, textAlign: 'center' }}>
            <Kicker color={C.ink2} style={{ fontSize: 15 }}>
              Sync server · event log
            </Kicker>
          </div>
        </div>

        {/* tablet */}
        <div
          style={{
            position: 'absolute',
            left: TAB.left,
            top: TAB.top,
            perspective: 1800,
            opacity: enter,
            transform: `translateX(${(1 - enter) * 120}px)`,
          }}
        >
          <div style={{ transform: `rotateY(${mix(-14, 0, push)}deg)`, transformOrigin: 'right center' }}>
            <Device
              src="tablet.png"
              kind="tablet"
              width={TAB.width}
              screenStyle={{ filter: `brightness(${lit}) saturate(${lit})` }}
            >
              <div style={{ position: 'absolute', inset: 0, background: C.lime, opacity: flash * 0.25 }} />
              <Ring left={2.5} top={46.2} w={95} h={6.2} t={ringA} />
              <Ring left={16.5} top={86} w={67} h={11.5} t={ringB} color={C.ember} />
            </Device>
          </div>
          <div style={{ position: 'absolute', right: 30, top: -58, opacity: 1 - push }}>
            <Chip label="TABLET B" value={f < 236 ? 'opening…' : 'resumed'} color={C.lime} />
          </div>
        </div>

        {/* state packets: server → tablet */}
        {STATE.map(([label, value], i) => {
          const appear = prog(f, 66 + i * 6, 16);
          const t = prog(f, 130 + i * 18, 46, IN_OUT);
          const angle = (i / STATE.length) * Math.PI * 2 + f / 40;
          const ox = ORB.x + Math.cos(angle) * 230 * (1 - t);
          const oy = ORB.y + 40 + Math.sin(angle) * 70 * (1 - t);
          const x = mix(ox, TAB_C.x, t);
          const y = mix(oy, TAB_C.y, t) - Math.sin(t * Math.PI) * 120;
          const gone = t >= 1;
          return (
            <div
              key={label}
              style={{
                position: 'absolute',
                left: x,
                top: y,
                transform: `translate(-50%, -50%) scale(${mix(0.85, 0.55, t)})`,
                opacity: gone ? 0 : appear * (1 - push),
              }}
            >
              <Chip label={label} value={value} />
            </div>
          );
        })}
      </AbsoluteFill>

      {/* words */}
      <div style={{ position: 'absolute', bottom: 70, width: '100%', opacity: 1 - push }}>
        <Kinetic text="Open the tablet." start={28} size={58} out={236} />
      </div>
      {f >= 290 && (
        <Caption
          kicker="Not saved data — working state"
          text="Same step. Same widget. Same unsaved words. Same caret."
          start={292}
          out={392}
          accent={['caret.']}
          maxWidth={720}
        />
      )}
      {f >= 396 && (
        <Caption
          kicker="Honest about the gap"
          text="And it says plainly what the offline laptop hasn’t sent yet."
          start={398}
          maxWidth={720}
        />
      )}
    </AbsoluteFill>
  );
}

function Ring({
  left,
  top,
  w,
  h,
  t,
  color = C.lime,
}: {
  left: number;
  top: number;
  w: number;
  h: number;
  t: number;
  color?: string;
}) {
  if (t <= 0) return null;
  return (
    <div
      style={{
        position: 'absolute',
        left: `${left}%`,
        top: `${top}%`,
        width: `${w}%`,
        height: `${h}%`,
        borderRadius: 10,
        border: `3px solid ${color}`,
        boxShadow: `0 0 0 ${(1 - t) * 30}px ${color}00, 0 0 30px ${color}aa`,
        opacity: t,
        transform: `scale(${mix(1.15, 1, t)})`,
      }}
    />
  );
}
