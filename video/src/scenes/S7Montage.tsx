import { AbsoluteFill, Img, Sequence, interpolate, staticFile, useCurrentFrame } from 'remotion';
import { Caption, Chip, prog } from '../lib';
import { C, IN_OUT } from '../theme';

const SHOTS = [
  {
    src: 'connect.png',
    focus: '62% 42%',
    kicker: 'Real data · no API keys',
    text: 'Live sources, previewed before you connect them.',
    chips: ['CoinGecko', 'ECB rates', 'Open-Meteo', 'npm', 'Wikimedia', 'any JSON', 'CSV'],
  },
  { src: 'syncmap.png', focus: '50% 48%', kicker: 'Live sync map', text: 'Every comet is a real operation, in flight.' },
  {
    src: 'timetravel.png',
    focus: '86% 40%',
    kicker: 'Event-sourced',
    text: 'Scrub through every edit ever made. Restore any moment.',
  },
  {
    src: 'access.png',
    focus: '86% 36%',
    kicker: 'Real accounts',
    text: 'Roles, private drafts, and remote sign-out for lost devices.',
  },
];
export const SHOT_LEN = 112;
const OVERLAP = 14;

/** Rapid, confident tour of real screens: each one pushed toward the part that matters. */
export function S7Montage() {
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      {SHOTS.map((s, i) => (
        <Sequence key={s.src} from={i * (SHOT_LEN - OVERLAP)} durationInFrames={SHOT_LEN}>
          <Shot {...s} />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
}

function Shot({
  src,
  focus,
  kicker,
  text,
  chips,
}: {
  src: string;
  focus: string;
  kicker: string;
  text: string;
  chips?: string[];
}) {
  const f = useCurrentFrame();
  const a = prog(f, 0, OVERLAP, IN_OUT) * (1 - prog(f, SHOT_LEN - OVERLAP, OVERLAP, IN_OUT));
  const zoom = interpolate(f, [0, SHOT_LEN], [1.04, 1.38], { easing: IN_OUT });
  return (
    <AbsoluteFill style={{ opacity: a }}>
      <AbsoluteFill style={{ overflow: 'hidden' }}>
        <Img
          src={staticFile(`shots/${src}`)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', transformOrigin: focus, transform: `scale(${zoom})` }}
        />
      </AbsoluteFill>
      <AbsoluteFill style={{ background: 'linear-gradient(0deg, rgba(8,8,7,0.92) 0%, rgba(8,8,7,0.55) 30%, transparent 55%)' }} />
      <Caption kicker={kicker} text={text} start={8} />
      {chips && (
        <div style={{ position: 'absolute', left: 120, bottom: 40, display: 'flex', gap: 12 }}>
          {chips.map((c, i) => (
            <div
              key={c}
              style={{ opacity: prog(f, 30 + i * 4, 12), transform: `translateY(${(1 - prog(f, 30 + i * 4, 12)) * 16}px)` }}
            >
              <Chip label="●" value={c} size={0.8} />
            </div>
          ))}
        </div>
      )}
    </AbsoluteFill>
  );
}
