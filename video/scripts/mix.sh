#!/bin/sh
# Mix the narration over the score: the music ducks under the voice (sidechain) and comes back
# between lines; the result is loudness-normalised for the web (-16 LUFS, -1.5 dBTP).
set -e
cd "$(dirname "$0")/.."
ffmpeg -y -v error -i public/score.wav -i public/voice.wav -filter_complex "\
[1:a]highpass=f=70,acompressor=threshold=-20dB:ratio=3:attack=5:release=90:makeup=2,pan=stereo|c0=c0|c1=c0,asplit=2[v1][v2];\
[0:a]volume=0.55[s];\
[s][v1]sidechaincompress=threshold=0.025:ratio=8:attack=20:release=450[duck];\
[duck][v2]amix=inputs=2:normalize=0:duration=first,loudnorm=I=-16:TP=-1.5:LRA=11,aresample=44100[out]" \
  -map "[out]" -c:a pcm_s16le public/mix.wav
echo "wrote public/mix.wav"
