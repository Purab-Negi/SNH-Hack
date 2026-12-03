"""
Narration for the walkthrough, spoken by Kokoro (open-weight TTS, runs locally).

Each line is placed on a cue (in seconds) that matches the picture. If a line runs into the
next cue it is gently sped up, never cut. Output: public/voice.wav (44.1 kHz mono, aligned to t=0).

    .tts/bin/python scripts/voice.py
"""
import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

VOICE = 'af_heart'  # warm US female
SR_OUT = 44100
TOTAL = 3380 / 30 + 0.5

# (cue in seconds, line, base speed). Cues follow the scene timeline in src/Video.tsx.
SCRIPT = [
    # cold open
    (0.35, 'You were in the middle of something.', 0.95),
    (2.25, 'Half a title. The cursor, exactly where you left it.', 0.98),
    (5.55, 'Then the Wi-Fi dropped.', 0.95),
    # title
    (7.70, 'Continuum. Websites that resume themselves.', 0.92),
    # handoff
    (12.3, 'Most apps save your data. Continuum saves where you were.', 1.0),
    (16.0, 'Your step. Your selection. Your unsaved words. Even your cursor.', 0.98),
    (20.7, 'Open the tablet, and it simply carries on.', 0.98),
    (24.4, 'And it’s honest. The laptop’s offline edits haven’t arrived yet, and it tells you so.', 1.03),
    # layers
    (29.8, 'Under the hood, state isn’t one thing.', 0.98),
    (32.9, 'Four layers, four owners. The shared document. Your unsaved work, which follows you. This device’s session. And the system itself.', 1.0),
    (41.2, 'That split is what makes resuming possible.', 0.98),
    # pipeline
    (44.2, 'Every keystroke becomes an operation. Stamped with a clock, and ordered once, by the server.', 1.0),
    (50.2, 'Lose the connection, and changes simply queue on the device.', 1.0),
    (54.6, 'Reconnect, and they replay exactly once, in order, checked again against permissions.', 1.02),
    # merge
    (60.9, 'Two devices edit the same title. One of them is offline.', 1.0),
    (64.7, 'Different words? Both survive.', 0.95),
    (68.6, 'A real clash? The newest edit wins, and the other is kept for review. Nothing is silently lost.', 1.02),
    # montage
    (76.3, 'Real data, with no API keys.', 0.98),
    (79.5, 'Every comet on the sync map is a real operation.', 1.0),
    (82.8, 'Scrub through every edit ever made.', 1.0),
    (85.9, 'Real accounts. Private drafts. Remote sign-out for a lost device.', 1.0),
    # numbers
    (90.3, 'And it’s measured, not promised. Two hundred devices in one workspace. Thirty-eight milliseconds at the ninety-fifth percentile. And forty-three automated tests.', 1.02),
    # outro
    (101.9, 'So close the laptop. Open the phone. Keep going.', 0.9),
    (108.2, 'Continuum. Websites that resume themselves.', 0.92),
]

kokoro = Kokoro('.tts/models/kokoro-v1.0.onnx', '.tts/models/voices-v1.0.bin')
track = np.zeros(int(TOTAL * SR_OUT), dtype=np.float32)


def trim(x, sr, thresh=0.004):
    """Remove leading/trailing silence so cues land on the first syllable."""
    idx = np.where(np.abs(x) > thresh)[0]
    if not len(idx):
        return x
    a = max(0, idx[0] - int(0.01 * sr))
    b = min(len(x), idx[-1] + int(0.06 * sr))
    return x[a:b]


def resample(x, sr_in, sr_out):
    n = int(len(x) * sr_out / sr_in)
    return np.interp(np.linspace(0, len(x) - 1, n), np.arange(len(x)), x).astype(np.float32)


report = []
for i, (cue, text, speed) in enumerate(SCRIPT):
    nxt = SCRIPT[i + 1][0] if i + 1 < len(SCRIPT) else TOTAL - 0.6
    room = nxt - cue - 0.15
    for attempt in range(6):
        audio, sr = kokoro.create(text, voice=VOICE, speed=speed, lang='en-us')
        audio = trim(audio, sr)
        dur = len(audio) / sr
        if dur <= room or speed >= 1.25:
            break
        speed = min(1.25, speed * (dur / room) * 1.01)
    clip = resample(audio, sr, SR_OUT)
    # short fades so no clip starts or ends with a click
    f = int(0.012 * SR_OUT)
    clip[:f] *= np.linspace(0, 1, f)
    clip[-f:] *= np.linspace(1, 0, f)
    i0 = int(cue * SR_OUT)
    i1 = min(len(track), i0 + len(clip))
    track[i0:i1] += clip[: i1 - i0]
    report.append(f'{cue:6.2f}s  {dur:4.1f}s / room {room:4.1f}s  speed {speed:.2f}  {"OVER" if dur > room else ""}  {text[:60]}')

peak = np.abs(track).max()
track = track / (peak + 1e-9) * 0.9
sf.write('public/voice.wav', track, SR_OUT, subtype='PCM_16')
print('\n'.join(report))
print('wrote public/voice.wav')
