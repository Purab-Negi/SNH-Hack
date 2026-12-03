import { AbsoluteFill, Audio, Sequence, getInputProps, staticFile } from 'remotion';
import { Grain, SceneFade } from './lib';
import { C } from './theme';
import { S1ColdOpen } from './scenes/S1ColdOpen';
import { S2Title } from './scenes/S2Title';
import { S3Handoff } from './scenes/S3Handoff';
import { S4Layers } from './scenes/S4Layers';
import { S5Pipeline } from './scenes/S5Pipeline';
import { S6Merge } from './scenes/S6Merge';
import { S7Montage } from './scenes/S7Montage';
import { S8Numbers } from './scenes/S8Numbers';
import { S9Outro } from './scenes/S9Outro';

/** Scene timeline in frames (30 fps). Neighbouring scenes overlap by 12 frames and dissolve. */
export const SCENES = [
  { id: 'cold-open', from: 0, dur: 212, C: S1ColdOpen },
  { id: 'title', from: 200, dur: 152, C: S2Title },
  { id: 'handoff', from: 340, dur: 540, C: S3Handoff },
  { id: 'layers', from: 868, dur: 452, C: S4Layers },
  { id: 'pipeline', from: 1308, dur: 512, C: S5Pipeline },
  { id: 'merge', from: 1808, dur: 482, C: S6Merge },
  { id: 'montage', from: 2278, dur: 424, C: S7Montage },
  { id: 'numbers', from: 2690, dur: 362, C: S8Numbers },
  { id: 'outro', from: 3040, dur: 340, C: S9Outro },
] as const;
export const DURATION = 3380;

export function Video() {
  return (
    <AbsoluteFill style={{ background: C.bg }}>
      {SCENES.map(({ id, from, dur, C: Scene }) => (
        <Sequence key={id} name={id} from={from} durationInFrames={dur}>
          <SceneFade dur={dur} inF={id === 'cold-open' ? 1 : 12} outF={id === 'outro' ? 1 : 12}>
            <Scene />
          </SceneFade>
        </Sequence>
      ))}
      <Grain />
      {/* `--props='{"audio":false}'` when frames are rendered as images and the score is muxed by ffmpeg */}
      {getInputProps().audio !== false && <Audio src={staticFile('score.wav')} volume={0.9} />}
    </AbsoluteFill>
  );
}
