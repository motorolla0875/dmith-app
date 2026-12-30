# Uso: python3 analyze.py entrada.mp3 salida.json   -> bpm, fase, cuadrícula y notas (fácil/normal/difícil)
import sys, json, numpy as np, librosa
src, out = sys.argv[1], sys.argv[2]
y, sr = librosa.load(src, sr=22050, mono=True); dur = len(y)/sr
hop = 128; fr = sr/hop
yh, yp = librosa.effects.hpss(y)
S = np.abs(librosa.stft(y, hop_length=hop)); f = librosa.fft_frequencies(sr=sr)
def band(lo, hi):
    m = (f >= lo) & (f < hi); return librosa.onset.onset_strength(S=librosa.amplitude_to_db(S[m]), sr=sr, hop_length=hop)
kick = band(30, 140); snare = band(1500, 5000); hat = band(7000, 11000)
oh = librosa.onset.onset_strength(y=yh, sr=sr, hop_length=hop)
full = librosa.onset.onset_strength(y=y, sr=sr, hop_length=hop)
# tempo aproximado
t0, _ = librosa.beat.beat_track(onset_envelope=full, sr=sr, hop_length=hop, start_bpm=124)
t0 = float(np.atleast_1d(t0)[0])
while t0 < 85: t0 *= 2
while t0 > 175: t0 /= 2
env = kick / (kick.max() + 1e-9) + 0.5 * full / (full.max() + 1e-9)
n = len(env)
best = None
for bpm in np.arange(t0 - 2.5, t0 + 2.5, 0.01):
    P = 60 / bpm; phs = np.arange(0, P, 0.004)
    ts = np.arange(0, dur - 1, P)
    idx = ((ts[None, :] + phs[:, None]) * fr).astype(int); idx = np.clip(idx, 0, n - 1)
    sc = env[idx].mean(axis=1); i = int(np.argmax(sc))
    if best is None or sc[i] > best[0]: best = (float(sc[i]), float(bpm), float(phs[i]))
_, bpm, ph = best
# afinar el bpm con más precisión
for bpm2 in np.arange(bpm - 0.02, bpm + 0.02, 0.001):
    P = 60 / bpm2; phs = np.arange(max(0, ph - 0.02), ph + 0.02, 0.001); ts = np.arange(0, dur - 1, P)
    idx = np.clip(((ts[None, :] + phs[:, None]) * fr).astype(int), 0, n - 1); sc = env[idx].mean(axis=1); i = int(np.argmax(sc))
    if sc[i] > best[0]: best = (float(sc[i]), float(bpm2), float(phs[i]))
_, bpm, ph = best; P = 60 / bpm
# corrección fina: medir el desfase cada 16 tiempos y ajustar una recta (descarta partes sin ritmo)
def offsets(P, ph):
    ts = np.arange(ph, dur - 1, P); offs = np.arange(-0.07, 0.0701, 0.002); xs = []; ys = []
    for s0 in range(0, len(ts) - 16, 8):
        seg = ts[s0:s0 + 16]; sc = np.array([full[np.clip(((seg + o) * fr).astype(int), 0, len(full) - 1)].mean() for o in offs])
        if sc.max() < 1.6 * np.median(sc): continue
        xs.append(s0 + 8); ys.append(offs[int(np.argmax(sc))])
    return np.array(xs, float), np.array(ys, float)
for it in range(3):
    xs, ys = offsets(P, ph)
    if len(xs) < 4: break
    keep = np.abs(ys - np.median(ys)) < 0.03
    for _ in range(4):
        if keep.sum() < 4: break
        b1, a1 = np.polyfit(xs[keep], ys[keep], 1)
        keep = np.abs(ys - (a1 + b1 * xs)) < 0.02
    if keep.sum() < 4: break
    b1, a1 = np.polyfit(xs[keep], ys[keep], 1)
    P = P + b1; ph = ph + a1
    while ph - P > -0.005: ph -= P
    while ph < -0.005: ph += P
bpm = 60 / P
if abs(bpm - round(bpm)) < 0.06:
    bpm = float(round(bpm)); P = 60 / bpm
    xs, ys = offsets(P, ph)
    if len(xs): ph += float(np.median(ys))
    while ph < -0.005: ph += P
grid = ph + np.arange(int((dur - ph) / (P / 4))) * P / 4
# ¿el ritmo se mueve? comparar con el seguidor de tiempos de librosa; si se separa, usar sus tiempos suavizados
_, bt = librosa.beat.beat_track(onset_envelope=full, sr=sr, hop_length=hop, bpm=bpm, tightness=300, units='time', trim=False)
variable = False
if len(bt) > 32:
    cg = ph + np.round((bt - ph) / P) * P
    err = bt - cg
    bad = np.mean(np.abs(err) > 0.035)
    # deriva sostenida: el error medio por tramos de 16 tiempos cambia más de 40 ms
    tr = [np.median(err[i:i + 16]) for i in range(0, len(err) - 16, 16)]
    if bad > 0.25 and (max(tr) - min(tr)) > 0.04:
        variable = True
        # suavizar los tiempos: recta local de ±8 tiempos
        sm = bt.copy(); idx = np.arange(len(bt))
        for i in range(len(bt)):
            lo, hi = max(0, i - 8), min(len(bt), i + 9); bb, aa = np.polyfit(idx[lo:hi], bt[lo:hi], 1); sm[i] = aa + bb * i
        # extender hacia el principio y el final
        pre = []; t = sm[0] - P
        while t > 0.05: pre.insert(0, t); t -= P
        post = []; t = sm[-1] + P
        while t < dur: post.append(t); t += P
        beats = np.concatenate([pre, sm, post])
        grid = np.concatenate([np.linspace(beats[i], beats[i + 1], 4, endpoint=False) for i in range(len(beats) - 1)])
def at(e, t): i = int(t * fr); return e[max(0, i - 3):i + 4].max()
A = {}
for k, e in (('k', kick), ('s', snare), ('x', hat), ('h', oh)):
    v = np.array([at(e, t) for t in grid]); A[k] = v / (np.percentile(v, 97) + 1e-9)
h, k, s = A['h'], A['k'], A['s']
C = librosa.feature.chroma_cqt(y=yh, sr=sr, hop_length=512); ct = librosa.times_like(C, sr=sr, hop_length=512)
rms = librosa.feature.rms(y=y, hop_length=512)[0]; rt = librosa.times_like(rms, sr=sr, hop_length=512)
def energy(a, b):
    m = (rt >= a) & (rt < b); return rms[m].mean() if m.any() else 0
N = len(grid)
Sc = np.maximum.reduce([h, 0.75 * s, 0.6 * k])
barE = np.array([energy(grid[i], grid[min(i + 16, N - 1)]) for i in range(0, N, 16)]); barE = barE / (barE.max() + 1e-9)
def pc_at(t):
    i = np.searchsorted(ct, t); seg = C[:, max(0, i - 1):i + 3].mean(axis=1); return int(np.argmax(seg))
def pick(th, mingap, beat_only=False, quiet_mult=1.6):
    sel = []; last = -99
    for i in range(N):
        if grid[i] > dur - 1.0: break
        if grid[i] < 0.4: continue
        e = barE[i // 16]
        if e < 0.12: continue  # silencio
        thr = th * (quiet_mult if e < 0.6 else 1.0)
        if beat_only and i % 4: continue
        v = Sc[i] if not beat_only else max(Sc[i], 0.8 * Sc[min(i + 1, N - 1)])
        if v < thr: continue
        if i - last < mingap:
            if sel and v > Sc[sel[-1]] * 1.25 and not beat_only: sel[-1] = i; last = i
            continue
        sel.append(i); last = i
    return sel
def lanes_for(sel):
    outl = []; lane = 1; prev = None; same = 0
    for i in sel:
        pc = pc_at(grid[i])
        if prev is not None:
            dd = ((pc - prev + 6) % 12) - 6
            if dd > 0: lane += 2 if dd >= 4 else 1
            elif dd < 0: lane -= 2 if dd <= -4 else 1
            else: lane += 1 if (same % 2 == 0 and lane < 3) or lane == 0 else -1; same += 1
            if lane > 3: lane = 2 if dd > 0 else 3
            if lane < 0: lane = 1 if dd < 0 else 0
        phrase = int(i // 64)
        outl.append(3 - lane if phrase % 2 else lane); prev = pc
    return outl
def build(sel, doubles=False):
    lanes = lanes_for(sel); notes = []
    for j, i in enumerate(sel):
        t = float(grid[i]); nxt = sel[j + 1] if j + 1 < len(sel) else None; du = 0.0
        if nxt is not None and nxt - i >= 8 and energy(grid[i], grid[nxt]) > 0.09 * (rms.max() / 0.3) and (barE[i // 16] < 0.75 or nxt - i >= 12):
            du = float(min(grid[nxt] - t - P / 2, 2 * P))
            if du < 0.35: du = 0
        notes.append([round(t, 3), lanes[j], round(du, 3)])
        if doubles and i % 16 == 0 and barE[i // 16] > 0.8 and Sc[i] > 0.7:
            notes.append([round(t, 3), lanes[j] + 2 if lanes[j] < 2 else lanes[j] - 2, 0])
    notes.sort(key=lambda q: (q[0], q[1])); clean = []
    for q in notes:
        if all(not (m[1] == q[1] and m[2] > 0 and m[0] < q[0] < m[0] + m[2] + 0.05) for m in clean[-6:]): clean.append(q)
    return clean
# densidad objetivo según bpm (canciones rápidas: menos notas por compás)
fast = bpm > 140
easy = build(pick(0.4, 8 if not fast else 12, beat_only=True))
normal = build(pick(0.46, 2 if not fast else 3, quiet_mult=1.45))
th = 0.46
while len(normal) / dur < 1.15 and th > 0.2:  # canciones con golpes poco marcados: bajar el umbral
    th *= 0.82; normal = build(pick(th, 2 if not fast else 3, quiet_mult=1.3))
    easy = build(pick(th * 0.87, 8 if not fast else 12, beat_only=True))
    hard = build(pick(th * 0.56, 2, quiet_mult=1.15), doubles=True)
hard = build(pick(0.26, 2, quiet_mult=1.25), doubles=True)
# fuerza aproximada (para elegir nivel ♪)
nps = len(normal) / dur
res = {'variable': variable, 'dur': round(dur, 2), 'bpm': round(bpm, 3), 'phase': round(ph, 3), 'nps': round(nps, 2), 'conf': round(best[0], 3), 'easy': easy, 'normal': normal, 'hard': hard}
json.dump(res, open(out, 'w'), separators=(',', ':'))
print(src.split('/')[-1], 'VAR' if variable else '', 'bpm', res['bpm'], 'ph', res['phase'], 'notas', len(easy), len(normal), len(hard), 'nps', res['nps'])
