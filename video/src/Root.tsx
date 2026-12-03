import { Composition, Still } from 'remotion';
import { DURATION, SCENES, Video } from './Video';
import { FPS, H, W } from './theme';

export function Root() {
  return (
    <>
      <Composition id="Continuum" component={Video} durationInFrames={DURATION} fps={FPS} width={W} height={H} />
      {/* A thumbnail for YouTube / the submission form. */}
      <Still id="Thumbnail" component={SCENES[1].C} width={W} height={H} />
    </>
  );
}
