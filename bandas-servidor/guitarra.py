# Agrega los niveles de guitarra (g_easy, g_normal, g_hard) a un chart hecho por analyze.py.
# Uso: python3 guitarra.py tema.mp3 chart.json   (reescribe chart.json)
import sys, json, numpy as np, librosa
mp3, cj = sys.argv[1], sys.argv[2]
CFG = {'easy': dict(src='normal', gap=0.28, rest=4, minhold=0.5),
       'normal': dict(src='normal', gap=0.2, rest=3, minhold=0.4),
       'hard': dict(src='hard', gap=0.15, rest=1, minhold=0.4)}
SR, HOP = 22050, 256
y, _ = librosa.load(mp3, sr=SR, mono=True)
yh, yp = librosa.effects.hpss(y)
S = np.abs(librosa.stft(yh, n_fft=2048, hop_length=HOP)); f = librosa.fft_frequencies(sr=SR, n_fft=2048)
harm = librosa.amplitude_to_db(S[(f > 180) & (f < 3500)].sum(0) + 1e-6)
ons = librosa.onset.onset_strength(y=y, sr=SR, hop_length=HOP)
thr = np.median(ons) * 2.2; fr = SR / HOP; nF = len(ons)
def F(t): return int(min(nF - 1, max(0, t * fr)))
def sustain(t, tmax):
    a = F(t + 0.06); ref = harm[a:F(t + 0.2)].max() if F(t + 0.2) > a else harm[a]
    j = F(t + 0.18)
    while j < F(tmax):
        if ons[j] > thr * 1.15 or harm[j] < ref - 9: break
        j += 1
    return j / fr - t
d = json.load(open(cj)); beat = 60 / d['bpm']; ph = d['phase']
for diff, c in CFG.items():
    base = sorted(d[c['src']], key=lambda n: n[0]); out = []; last = -9
    for t, lane, dur in base:
        if t - last < c['gap']: continue
        b = (t - ph) / beat; pos = b % 16
        if pos >= 16 - c['rest'] and abs(b - round(b)) > 0.12 and round(b) % 2: continue
        out.append([t, lane, dur]); last = t
    res = []; idx = 0
    while idx < len(out):
        t, lane, dur = out[idx]
        nxt = out[idx + 1][0] if idx + 1 < len(out) else t + 4
        L = sustain(t, t + 3.2)
        if L >= c['minhold']:
            end = t + L; j = idx + 1
            while j < len(out) and out[j][0] < end - 0.12 and ons[F(out[j][0])] < thr * 0.9: j += 1
            nxt = out[j][0] if j < len(out) else t + 4
            dur = round(max(dur, min(L, nxt - t - 0.18)), 3)
            if dur < c['minhold']: dur = 0.0
            res.append([t, lane, dur]); idx = j; continue
        res.append([t, lane, 0.0 if dur < c['minhold'] else min(dur, nxt - t - 0.18)]); idx += 1
    d['g_' + diff] = [[round(a, 3), b, round(max(0, cc), 3)] for a, b, cc in res]
json.dump(d, open(cj, 'w'), separators=(',', ':'))
print('ok', len(d['g_easy']), len(d['g_normal']), len(d['g_hard']))
