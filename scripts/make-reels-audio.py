# Generates a clean, warm 18.0s stereo 48kHz upbeat tech-lofi soundtrack + subtle transition chimes
# for the DocuEdit Android Instagram Reels video. Zero external dependencies, zero copyright issues.
import math
import os
import struct
import wave

SR = 48000
DUR = 18.0
N = int(SR * DUR)

def midi_hz(m):
    return 440.0 * (2.0 ** ((m - 69) / 12.0))

L = [0.0] * N
R = [0.0] * N

def add_note(start_s, dur_s, midi, amp=0.14, pan=0.0, decay=3.2, brightness=0.35):
    f = midi_hz(midi)
    i0 = max(0, int(start_s * SR))
    i1 = min(N, int((start_s + dur_s) * SR))
    gL = math.cos((pan + 1.0) * math.pi / 4.0) * amp
    gR = math.sin((pan + 1.0) * math.pi / 4.0) * amp
    w1 = 2.0 * math.pi * f / SR
    w2 = 2.0 * w1
    w3 = 3.0 * w1
    atk = int(0.012 * SR)
    for i in range(i0, i1):
        k = i - i0
        t = k / SR
        env = (k / atk) if k < atk else math.exp(-decay * (t - 0.012))
        s = (
            math.sin(w1 * k)
            + brightness * math.exp(-6.0 * t) * math.sin(w2 * k)
            + (brightness * 0.35) * math.exp(-10.0 * t) * math.sin(w3 * k)
        ) * env
        L[i] += s * gL
        R[i] += s * gR

def add_kick(start_s, amp=0.22):
    i0 = max(0, int(start_s * SR))
    i1 = min(N, int((start_s + 0.16) * SR))
    phase = 0.0
    for i in range(i0, i1):
        t = (i - i0) / SR
        freq = 52.0 + 95.0 * math.exp(-38.0 * t)
        phase += 2.0 * math.pi * freq / SR
        env = math.exp(-18.0 * t) * (1.0 - math.exp(-280.0 * t))
        v = math.sin(phase) * env * amp
        L[i] += v
        R[i] += v

def add_click(start_s, amp=0.07, pan=0.0):
    # Soft crisp rim/snap pulse
    i0 = max(0, int(start_s * SR))
    i1 = min(N, int((start_s + 0.045) * SR))
    gL = math.cos((pan + 1.0) * math.pi / 4.0) * amp
    gR = math.sin((pan + 1.0) * math.pi / 4.0) * amp
    for i in range(i0, i1):
        t = (i - i0) / SR
        env = math.exp(-85.0 * t)
        v = (math.sin(2.0 * math.pi * 1650.0 * t) + 0.5 * math.sin(2.0 * math.pi * 2480.0 * t)) * env
        L[i] += v * gL
        R[i] += v * gR

def add_chime(start_s, notes, amp=0.08):
    for idx, m in enumerate(notes):
        add_note(start_s + idx * 0.065, 0.55, m, amp=amp, pan=-0.25 + 0.25 * idx, decay=5.5, brightness=0.5)

# 120 BPM (0.5s per beat, 2.0s per bar -> 9 bars in 18s)
# Warm modern progression: Fmaj7 -> G6 -> Em7 -> Am7
chords = [
    [53, 60, 64, 69],  # Fmaj7
    [55, 62, 64, 71],  # G6
    [52, 59, 62, 67],  # Em7
    [57, 64, 67, 72],  # Am7
]
arp_notes = [
    [72, 76, 79, 81],
    [74, 79, 81, 83],
    [71, 74, 76, 79],
    [72, 76, 79, 84],
]

for bar in range(9):
    t0 = bar * 2.0
    ch = chords[bar % 4]
    ar = arp_notes[bar % 4]
    # Warm pad/electric piano chord on beat 1 & gentle echo on beat 3
    for idx, m in enumerate(ch):
        add_note(t0, 1.9, m, amp=0.075, pan=-0.35 + 0.23 * idx, decay=1.4, brightness=0.18)
        if bar >= 1 and bar < 8:
            add_note(t0 + 1.0, 0.9, m + 12 if idx == 3 else m, amp=0.04, pan=0.25 - 0.15 * idx, decay=2.8, brightness=0.22)
    # Soft rhythmic groove starting from bar 1 (2.0s) through bar 7
    if 1 <= bar <= 7:
        add_kick(t0 + 0.0, 0.20)
        add_kick(t0 + 1.0, 0.17)
        add_kick(t0 + 1.75, 0.11)
        add_click(t0 + 0.5, 0.065, pan=-0.2)
        add_click(t0 + 1.5, 0.065, pan=0.2)
        # Light marimba pluck melody on 8th notes
        for step in range(4):
            m = ar[step % len(ar)]
            add_note(t0 + step * 0.5 + 0.25, 0.35, m, amp=0.055, pan=-0.3 + 0.2 * step, decay=7.5, brightness=0.45)

# Scene transition chimes synced to visual beats
add_chime(2.8, [72, 76, 79], amp=0.085)
add_chime(6.0, [74, 79, 83], amp=0.08)
add_chime(9.4, [76, 79, 84], amp=0.085)
add_chime(12.8, [79, 83, 86], amp=0.08)
add_chime(15.6, [72, 76, 79, 84], amp=0.095)

# Smooth fade in (0.15s) and fade out (1.2s) + soft limiter
out_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'resources', 'instagram-reels')
os.makedirs(out_dir, exist_ok=True)
wav_path = os.path.join(os.environ['TEMP'], 'docuedit-reels-audio.wav')

fade_in = int(0.15 * SR)
fade_out = int(1.2 * SR)
frames = bytearray(N * 4)
for i in range(N):
    g = 1.0
    if i < fade_in:
        g = i / fade_in
    elif i > N - fade_out:
        g = (N - i) / fade_out
    vl = math.tanh(L[i] * g * 1.15)
    vr = math.tanh(R[i] * g * 1.15)
    struct.pack_into('<hh', frames, i * 4, int(vl * 30000), int(vr * 30000))

with wave.open(wav_path, 'wb') as wf:
    wf.setnchannels(2)
    wf.setsampwidth(2)
    wf.setframerate(SR)
    wf.writeframes(frames)

print('Audio written:', wav_path, os.path.getsize(wav_path))
