"""
Procedural soundtrack for the Continuum walkthrough: no samples, no licences.
Every hit, whoosh and tick is placed on a frame from the edit (30 fps), so sound and picture lock.

    python3 scripts/score.py   ->  public/score.wav
"""
import wave
import numpy as np

SR = 44100
FPS = 30
DUR = 3380 / FPS + 0.5
N = int(SR * DUR)
t = np.arange(N) / SR
rng = np.random.default_rng(7)
L = np.zeros(N)
R = np.zeros(N)


def sec(frame):
    return frame / FPS


def env(n, a, d):
    """attack / exponential decay envelope, n samples."""
    x = np.arange(n) / SR
    return np.minimum(1, x / max(a, 1e-4)) * np.exp(-x / max(d, 1e-4))


def place(sig, at, gain=1.0, pan=0.0):
    i = int(at * SR)
    if i >= N:
        return
    j = min(N, i + len(sig))
    s = sig[: j - i] * gain
    L[i:j] += s * (1 - max(0, pan))
    R[i:j] += s * (1 + min(0, pan))


def bandnoise(n, lo, hi):
    """noise with energy only between lo and hi Hz (FFT filter)."""
    x = rng.standard_normal(n)
    X = np.fft.rfft(x)
    fr = np.fft.rfftfreq(n, 1 / SR)
    X[(fr < lo) | (fr > hi)] = 0
    y = np.fft.irfft(X, n)
    return y / (np.abs(y).max() + 1e-9)


def note(f):
    return 440 * 2 ** ((f - 69) / 12)


# ---------------------------------------------------------------- pad: slow chords that breathe
# A minor → F → C → G, one chord every ~7.5 s; the end card resolves to C major add9.
PROG = [[57, 60, 64, 69], [53, 57, 60, 65], [48, 55, 60, 64], [55, 59, 62, 67]]
CHORD = 7.5
end_card = sec(3236)
pad = np.zeros(N)
for k in range(int(DUR / CHORD) + 1):
    start = k * CHORD
    if start >= end_card:
        break
    notes = PROG[k % 4]
    n = int(SR * (CHORD + 2.5))
    x = np.arange(n) / SR
    e = np.minimum(1, x / 2.2) * np.minimum(1, np.maximum(0, (CHORD + 2.5 - x) / 2.5))
    s = np.zeros(n)
    for m in notes:
        for det in (-0.06, 0.06):
            fr = note(m) * 2 ** (det / 12)
            s += np.sin(2 * np.pi * fr * x) + 0.18 * np.sin(2 * np.pi * 2 * fr * x) + 0.06 * np.sin(2 * np.pi * 3 * fr * x)
    i = int(start * SR)
    j = min(N, i + n)
    pad[i:j] += (s * e)[: j - i]
# resolution chord on the end card
n = int(SR * (DUR - end_card))
x = np.arange(n) / SR
s = sum(np.sin(2 * np.pi * note(m) * x) + 0.15 * np.sin(4 * np.pi * note(m) * x) for m in (48, 55, 60, 62, 64, 67, 72))
place(s * np.minimum(1, x / 0.08) * np.exp(-x / 3.5), end_card, 0.05)
# the cold open is sparse: the pad enters after the Wi-Fi drops
pad *= np.clip((t - 4.4) / 2.0, 0.0, 1.0) * 0.6 + np.clip(1 - t / 4.4, 0, 1) * 0.0 + 0.0
pad *= 0.034
L += pad
R += pad * 0.97

# ---------------------------------------------------------------- sound design
def impact(at, g=1.0):
    n = int(SR * 2.2)
    x = np.arange(n) / SR
    fr = 34 + 70 * np.exp(-x * 9)
    body = np.sin(2 * np.pi * np.cumsum(fr) / SR) * np.exp(-x * 2.4)
    place(body, at, 0.45 * g)
    place(bandnoise(int(SR * 0.5), 200, 3000) * env(int(SR * 0.5), 0.002, 0.08), at, 0.12 * g)


def whoosh(end_at, length=1.1, g=1.0):
    n = int(SR * length)
    x = np.arange(n) / SR
    shape = (x / length) ** 2.2
    s = bandnoise(n, 600, 7000) * shape * np.minimum(1, (length - x) / 0.05)
    place(s, end_at - length, 0.16 * g, pan=-0.3)
    place(s[::-1] * 0.0, end_at, 0)


def tick(at, f=2400, g=1.0, pan=0.0):
    n = int(SR * 0.09)
    x = np.arange(n) / SR
    place(np.sin(2 * np.pi * f * x) * np.exp(-x * 60), at, 0.10 * g, pan)


def chime(at, base=76, g=1.0):
    n = int(SR * 3)
    x = np.arange(n) / SR
    s = np.zeros(n)
    for k, (mult, amp) in enumerate([(1, 1), (2.01, 0.4), (3.02, 0.22), (4.2, 0.1)]):
        s += amp * np.sin(2 * np.pi * note(base) * mult * x) * np.exp(-x * (1.6 + k))
    place(s, at, 0.07 * g, pan=0.2)
    place(s, at + 0.012, 0.05 * g, pan=-0.2)


def glitch(at):
    n = int(SR * 0.42)
    s = bandnoise(n, 300, 9000)
    s = np.round(s * 6) / 6  # bit-crush
    gate = (np.floor(np.arange(n) / (SR * 0.03)) % 2 == 0).astype(float)
    place(s * gate * env(n, 0.001, 0.2), at, 0.22)
    n2 = int(SR * 0.6)
    x = np.arange(n2) / SR
    place(np.sin(2 * np.pi * (220 - 160 * x / 0.6) * x) * np.exp(-x * 4), at, 0.12)


def pulse(start, end, bpm=100, g=1.0):
    step = 60 / bpm
    k = 0
    while start + k * step < end:
        n = int(SR * 0.35)
        x = np.arange(n) / SR
        fr = 48 + 40 * np.exp(-x * 30)
        place(np.sin(2 * np.pi * np.cumsum(fr) / SR) * np.exp(-x * 9), start + k * step, 0.22 * g)
        k += 1


def typing(start, end, per=0.065):
    k = 0
    while start + k * per < end:
        tick(start + k * per + rng.uniform(-0.01, 0.01), f=rng.uniform(3200, 4200), g=0.35, pan=rng.uniform(-0.2, 0.2))
        k += 1


# cold open: typing, caret moves, then the network dies
typing(sec(62), sec(112))
for k in range(6):
    tick(sec(118) + k * 0.1, f=1800, g=0.4)
glitch(sec(150))

# title
whoosh(sec(212))
impact(sec(212), 1.2)
chime(sec(236), 76, 0.8)

# handoff: state packets land one by one on the tablet
whoosh(sec(340 + 40), 0.8, 0.6)
for i in range(5):
    tick(sec(340 + 130 + i * 18 + 46), f=1600 + i * 180, g=0.9, pan=0.4)
impact(sec(340 + 238), 0.7)
whoosh(sec(340 + 250 + 60), 1.6, 0.5)

# layers explode
whoosh(sec(868 + 92), 1.2, 0.8)
for i in range(3):
    tick(sec(868 + 100 + (2 - i) * 26 + 20), f=900 + i * 200, g=0.8)
impact(sec(868 + 208), 0.5)

# pipeline: one op travels, the network drops, the queue replays
pulse(sec(1308), sec(1308 + 500), 100, 0.9)
for i in range(5):
    tick(sec(1308 + 60 + i * 22), f=2000 + i * 150, g=0.7)
tick(sec(1308 + 120), f=3000, g=1.2)
glitch(sec(1308 + 175))
for k in range(3):
    tick(sec(1308 + 190 + k * 28 + 22), f=900, g=0.9)
for k in range(3):
    tick(sec(1308 + 336 + k * 14 + 40), f=2600 + k * 200, g=1.0)
whoosh(sec(1308 + 420), 0.9, 0.6)

# merge
whoosh(sec(1808 + 120 + 60), 1.4, 0.7)
chime(sec(1808 + 186), 79, 1.2)
tick(sec(1808 + 258 + 10), 1500, 0.8, -0.3)
tick(sec(1808 + 270 + 10), 1100, 0.8, 0.3)
whoosh(sec(1808 + 345 + 20), 1.0, 0.6)

# montage cuts
for k in range(4):
    whoosh(sec(2278 + k * 98 + 8), 0.7, 0.5)
pulse(sec(2278), sec(2278 + 420), 100, 0.6)

# numbers count up
impact(sec(2690 + 4), 0.8)
for i in range(4):
    tick(sec(2690 + 24 + i * 10), 1800 + i * 300, 0.9)
for i in range(7):
    tick(sec(2690 + 120 + i * 6), 3000, 0.4)

# outro
for i in range(3):
    impact(sec(3040 + 20 + i * 34), 0.35 + 0.2 * i)
whoosh(sec(3236), 1.4, 0.8)
chime(sec(3236), 72, 1.4)

# ---------------------------------------------------------------- master
mix = np.stack([L, R], axis=1)
mix = np.tanh(mix * 2.2) / np.tanh(2.2)  # gentle glue
fade = np.clip((DUR - 0.6 - t) / 1.4, 0, 1)[:, None]
mix *= fade
mix /= np.abs(mix).max() + 1e-9
mix *= 0.89
pcm = (mix * 32767).astype(np.int16)
with wave.open('public/score.wav', 'wb') as w:
    w.setnchannels(2)
    w.setsampwidth(2)
    w.setframerate(SR)
    w.writeframes(pcm.tobytes())
print(f'wrote public/score.wav · {DUR:.1f}s')
