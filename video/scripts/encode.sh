#!/bin/sh
# Encode the rendered frame sequence + soundtrack into the final MP4 with the system ffmpeg.
# (Remotion's bundled ffmpeg needs macOS 15+, so frames are rendered as images first.)
set -e
cd "$(dirname "$0")/.."
first=$(ls out/frames | head -1)
pattern="out/frames/$(echo "$first" | sed -E 's/[0-9]+\.jpeg$//')%0$(echo "$first" | sed -E 's/.*-([0-9]+)\.jpeg$/\1/' | wc -c | tr -d ' ' | awk '{print $1-1}')d.jpeg"
ffmpeg -y -v error -stats -framerate 30 -i "$pattern" -i "$( [ -f public/mix.wav ] && echo public/mix.wav || echo public/score.wav )" \
  -c:v libx264 -preset slow -crf 17 -pix_fmt yuv420p -profile:v high \
  -c:a aac -b:a 192k -shortest -movflags +faststart \
  out/continuum-walkthrough.mp4
echo "wrote out/continuum-walkthrough.mp4"
