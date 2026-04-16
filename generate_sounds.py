#!/usr/bin/env python3
"""
眠境 - 100款助眠声音生成器
使用 Python 标准库生成真实 WAV 音频文件，无需任何第三方依赖
"""
import wave, struct, math, random, os, sys

SR   = 22050   # 采样率
DUR  = 4       # 每个音频时长（秒）
N    = SR * DUR
OUT  = 'sounds'
os.makedirs(OUT, exist_ok=True)
random.seed(42)  # 固定随机种子，保证可复现

# ═══════════════════════════════════════════
#  基础工具
# ═══════════════════════════════════════════
def clamp(x, lo=-1.0, hi=1.0):
    return max(lo, min(hi, x))

def save_mono(filename, samples):
    """保存单声道 WAV"""
    samples = [clamp(s) for s in samples]
    with wave.open(filename, 'w') as f:
        f.setnchannels(1); f.setsampwidth(2); f.setframerate(SR)
        f.writeframes(struct.pack(f'<{N}h', *[int(s * 32767) for s in samples]))

def save_stereo(filename, left, right):
    """保存双声道 WAV（双耳节拍用）"""
    with wave.open(filename, 'w') as f:
        f.setnchannels(2); f.setsampwidth(2); f.setframerate(SR)
        frames = []
        for l, r in zip(left, right):
            frames.append(int(clamp(l) * 32767))
            frames.append(int(clamp(r) * 32767))
        f.writeframes(struct.pack(f'<{N*2}h', *frames))

def norm(s, target=0.88):
    """归一化"""
    pk = max(abs(x) for x in s) or 1
    f  = target / pk
    return [x * f for x in s]

def gain(s, g):
    return [x * g for x in s]

def mix(*args):
    """多信号等权混合"""
    w = 1.0 / len(args)
    return [sum(a[i] * w for a in args) for i in range(N)]

def mix_w(pairs):
    """加权混合: pairs = [(samples, weight), ...]"""
    return [sum(s[i] * w for s, w in pairs) for i in range(N)]

def seamless(s, fade_ms=80):
    """首尾交叉淡入淡出，使循环无缝"""
    fn = int(SR * fade_ms / 1000)
    s  = list(s)
    for i in range(fn):
        a = i / fn
        s[i] = s[i] * a + s[N - fn + i] * (1 - a)
    return s

# ═══════════════════════════════════════════
#  噪声生成器
# ═══════════════════════════════════════════
def white():
    return [random.random() * 2 - 1 for _ in range(N)]

def pink():
    """Paul Kellet 算法"""
    b = [0.0] * 7
    out = []
    for _ in range(N):
        w = random.random() * 2 - 1
        b[0]=0.99886*b[0]+w*0.0555179; b[1]=0.99332*b[1]+w*0.0750759
        b[2]=0.96900*b[2]+w*0.1538520; b[3]=0.86650*b[3]+w*0.3104856
        b[4]=0.55000*b[4]+w*0.5329522; b[5]=-0.7616*b[5]-w*0.0168980
        out.append((sum(b[:6]) + b[6] + w*0.5362) * 0.11)
        b[6] = w * 0.115926
    return out

def brown():
    last, out = 0.0, []
    for _ in range(N):
        w = random.random() * 2 - 1
        v = (last + 0.02 * w) / 1.02; last = v
        out.append(v * 3.5)
    return out

def blue():
    prev, out = 0.0, []
    for _ in range(N):
        w = random.random() * 2 - 1
        out.append((w - prev) * 0.5); prev = w
    return out

def violet():
    p1, p2, out = 0.0, 0.0, []
    for _ in range(N):
        w = random.random() * 2 - 1
        out.append((w - 2*p1 + p2) * 0.25); p2, p1 = p1, w
    return out

# ═══════════════════════════════════════════
#  滤波器（一阶 IIR）
# ═══════════════════════════════════════════
def lp(s, fc):
    rc = 1/(2*math.pi*fc); dt = 1/SR; a = dt/(rc+dt)
    out = []; v = s[0]
    for x in s: v = v + a*(x - v); out.append(v)
    return out

def hp(s, fc):
    rc = 1/(2*math.pi*fc); dt = 1/SR; a = rc/(rc+dt)
    out = []; pi = s[0]; po = 0.0
    for x in s:
        v = a*(po + x - pi); out.append(v); pi = x; po = v
    return out

def bp(s, lo, hi):
    return hp(lp(s, hi), lo)

# ═══════════════════════════════════════════
#  振荡器
# ═══════════════════════════════════════════
def sine(freq, amp=1.0, phase=0.0):
    return [math.sin(2*math.pi*freq*i/SR + phase) * amp for i in range(N)]

def sine_decay(freq, amp=0.35, decay=0.9998):
    return [math.sin(2*math.pi*freq*i/SR) * amp * math.pow(decay, i) for i in range(N)]

# ═══════════════════════════════════════════
#  复合声音构建块
# ═══════════════════════════════════════════

def rain_sound(hp_fc=1200, lp_fc=8000, drop_rate=0.15,
               drop_fmin=800, drop_fmax=2500, thunder=0.0, wind_g=0.0):
    """通用雨声合成"""
    base = gain(hp(lp(white(), lp_fc), hp_fc), 0.55)
    result = list(base)
    # 水滴声
    t = 0
    while t < N:
        gap = int(SR * (0.01 + random.random() * drop_rate))
        t += gap
        if t < N:
            f = drop_fmin + random.random() * (drop_fmax - drop_fmin)
            for k in range(min(int(SR * 0.08), N - t)):
                env = math.exp(-k / (SR * 0.02)) * 0.022
                result[t + k] += math.sin(2*math.pi*f*k/SR) * env
    # 雷声底层
    if thunder > 0:
        result = mix_w([(result, 1 - thunder * 0.4),
                        (gain(lp(brown(), 180), thunder), thunder * 0.4)])
    # 风混入
    if wind_g > 0:
        result = mix_w([(result, 1 - wind_g),
                        (gain(bp(pink(), 200, 600), wind_g), wind_g)])
    return seamless(norm(result))

def fire_sound(drone_fc=200, drone_g=0.55, crackle_freq=800, crackle_g=0.05):
    """篝火/炉火声"""
    base = gain(lp(brown(), drone_fc), drone_g)
    result = list(base)
    t = 0
    while t < N:
        delay = int(SR * (0.05 + random.random() * crackle_freq / 8000))
        t += delay
        if t < N:
            f = 80 + random.random() * 200
            for k in range(min(int(SR * 0.12), N - t)):
                env = math.exp(-k / (SR * 0.025)) * crackle_g * (0.5 + random.random() * 0.5)
                result[t + k] += math.sin(2*math.pi*f*k/SR) * env
    return seamless(norm(result))

def wind_sound(bp_lo=250, bp_hi=800, gust_period=4.0, gust_var=3.0):
    """风声（含阵风调制）"""
    s = bp(pink(), bp_lo, bp_hi)
    env = []
    t = 0; cur = 0.2
    for i in range(N):
        if t <= 0:
            target = 0.1 + random.random() * 0.85
            period = int(SR * (gust_period + random.random() * gust_var))
            t = period
        cur = cur + (target - cur) / max(t, 1) * 80
        env.append(max(0.05, min(1.0, cur)))
        t -= 1
    return seamless(norm([x * e for x, e in zip(s, env)]))

def birds_sound(wind_fc=600, wind_g=0.18,
                bird_lo=1800, bird_hi=3500,
                bird_gap_lo=0.8, bird_gap_hi=3.0,
                n_notes=4, chirp_g=0.045):
    """鸟鸣/自然声"""
    base = gain(bp(pink(), 200, wind_fc), wind_g)
    result = list(base)
    t = int(SR * 0.3)
    while t < N:
        gap = int(SR * (bird_gap_lo + random.random() * (bird_gap_hi - bird_gap_lo)))
        t += gap
        if t < N:
            bfreq = bird_lo + random.random() * (bird_hi - bird_lo)
            nn    = 1 + int(random.random() * n_notes)
            for j in range(nn):
                st = t + int(j * SR * (0.1 + random.random() * 0.07))
                if st < N:
                    f2 = bfreq + random.random() * 400
                    for k in range(min(int(SR * 0.22), N - st)):
                        env = math.exp(-k / (SR * 0.07)) * chirp_g
                        result[st + k] += math.sin(2*math.pi*f2*k/SR) * env
    return seamless(norm(result))

def insects_sound(freqs, lfo_freqs, wind_fc=400, wind_g=0.1):
    """虫鸣声（调制振荡器）"""
    base = gain(bp(pink(), 150, wind_fc), wind_g)
    osc_total = [0.0] * N
    for freq, lfo_f, g in zip(freqs, lfo_freqs, [0.04]*len(freqs)):
        for i in range(N):
            lfo = 0.5 + 0.5 * math.sin(2*math.pi*lfo_f*i/SR)
            osc_total[i] += math.sin(2*math.pi*freq*i/SR) * g * lfo
    return seamless(norm(mix_w([(base, 0.25), (osc_total, 0.75)])))

def bowl_sound(freq, harmonics=(1, 2.756, 5.404), decay=0.9998):
    """颂钵/唱钵"""
    result = [0.0] * N
    amps = [0.35, 0.18, 0.08]
    for h, a in zip(harmonics, amps):
        f = freq * h
        for i in range(N):
            result[i] += math.sin(2*math.pi*f*i/SR) * a * math.pow(decay, i)
    noise_base = gain(lp(pink(), 400), 0.04)
    return seamless(norm(mix_w([(result, 0.88), (noise_base, 0.12)])))

def tone_sound(freq_amps, noise_fc=500, noise_g=0.06):
    """纯音调（频率疗愈）"""
    result = [0.0] * N
    for freq, amp in freq_amps:
        for i in range(N):
            # 轻微颤音
            vib = 1 + 0.003 * math.sin(2*math.pi*5*i/SR)
            result[i] += math.sin(2*math.pi*freq*vib*i/SR) * amp
    nb = gain(lp(pink(), noise_fc), noise_g)
    return seamless(norm(mix_w([(result, 0.88), (nb, 0.12)])))

def binaural_sound(carrier, beat):
    """双耳节拍（立体声）"""
    nb = gain(lp(pink(), 500), 0.06)
    left  = [math.sin(2*math.pi*carrier*i/SR)*0.38 + nb[i] for i in range(N)]
    right = [math.sin(2*math.pi*(carrier+beat)*i/SR)*0.38 + nb[i] for i in range(N)]
    return left, right

def mech_sound(base_freq=80, harmonics=(1,2,3,4),
               drone_g=0.2, rumble_g=0.35, woosh_g=0.0):
    """机械/交通声"""
    rumble = gain(lp(brown(), 300), rumble_g)
    drone  = [0.0] * N
    for k, h in enumerate(harmonics):
        f = base_freq * h
        for i in range(N):
            drone[i] += math.sin(2*math.pi*f*i/SR) * drone_g / (k + 1)
    result = mix_w([(rumble, 0.5), (drone, 0.5)])
    if woosh_g > 0:
        result = mix_w([(result, 0.72), (gain(bp(pink(), 700, 1800), woosh_g), 0.28)])
    return seamless(norm(result))

# ═══════════════════════════════════════════
#  生成全部100款声音
# ═══════════════════════════════════════════

total = 0

def s(name, samples_or_pair, stereo=False):
    global total
    path = f'{OUT}/{name}.wav'
    if stereo:
        save_stereo(path, *samples_or_pair)
        sz = os.path.getsize(path)
    else:
        save_mono(path, samples_or_pair)
        sz = os.path.getsize(path)
    total += sz
    print(f'  {name}.wav  ({sz//1024}KB)')

print('\n🎵 眠境 - 生成100款助眠声音...\n')

# ── 雨声类 12款 ──────────────────────────────
print('🌧  雨声类 (12款)')
s('rain-light',     rain_sound(2400, 5000, 0.08, 1200, 3200))
s('rain-medium',    rain_sound(1200, 8000, 0.18, 800, 2500))
s('rain-heavy',     rain_sound(600,  12000,0.35, 400, 2000, thunder=0.15))
s('rain-storm',     rain_sound(400,  14000,0.55, 300, 1500, thunder=0.35, wind_g=0.25))
s('rain-thunder',   rain_sound(800,  10000,0.25, 600, 2000, thunder=0.50))
s('rain-drip',      rain_sound(3000, 4500, 0.03, 1600, 4000))
s('rain-window',    rain_sound(2000, 6000, 0.07, 1000, 2800))
s('rain-tropical',  rain_sound(500,  16000,0.65, 200, 2200, wind_g=0.2))
s('rain-mountain',  rain_sound(1600, 7000, 0.16, 900, 2800, wind_g=0.15))
s('rain-umbrella',  rain_sound(3000, 5000, 0.08, 2000, 5000))
s('rain-afterrain', rain_sound(2800, 4000, 0.03, 1600, 3800))
s('rain-sleet',     rain_sound(3500, 6000, 0.06, 2500, 6000))

# ── 水声类 10款 ──────────────────────────────
print('\n💧  水声类 (10款)')
# 海浪：慢速幅度调制
_p = lp(pink(), 1200)
ocean = seamless(norm([_p[i]*(0.5+0.5*math.sin(2*math.pi*i/(SR*6))) for i in range(N)]))
s('water-ocean',   ocean)
_p2 = lp(pink(), 900)
shore = seamless(norm([_p2[i]*(0.45+0.55*math.sin(2*math.pi*i/(SR*7.5))) for i in range(N)]))
s('water-shore',   shore)
s('water-stream',  seamless(norm(bp(white(),  800, 3000))))
s('water-waterfall',seamless(norm(gain(lp(white(), 6000), 0.7))))
s('water-brook',   seamless(norm(bp(pink(), 600, 2500))))
_p3 = lp(pink(), 800)
lake = seamless(norm([_p3[i]*(0.3+0.7*abs(math.sin(2*math.pi*i/(SR*9)))) for i in range(N)]))
s('water-lake',    lake)
s('water-drops',   rain_sound(3500, 4500, 0.03, 1800, 4500))
s('water-hotspring',seamless(norm(gain(lp(brown(), 600), 0.6))))
s('water-fountain',seamless(norm(bp(white(), 1200, 4000))))
s('water-pipe',    seamless(norm(gain(lp(brown(), 380), 0.6))))

# ── 风声类 8款 ───────────────────────────────
print('\n💨  风声类 (8款)')
s('wind-gentle',   wind_sound(200, 600,  5, 4))
s('wind-gust',     wind_sound(300, 900,  3, 2))
s('wind-tunnel',   wind_sound(150, 500,  8, 2))
s('wind-north',    wind_sound(180, 700,  2.5, 1.5))
s('wind-bamboo',   wind_sound(500, 1500, 4, 3))
s('wind-desert',   wind_sound(120, 400,  8, 6))
s('wind-mountain', wind_sound(250, 800,  4, 3))
s('wind-sea',      wind_sound(180, 600,  7, 4))

# ── 自然类 10款 ──────────────────────────────
print('\n🌿  自然类 (10款)')
s('nature-forest',    birds_sound(600, 0.2, 1800, 3500, 0.8, 3.5, 4, 0.04))
s('nature-birds',     birds_sound(500, 0.12, 2000, 5000, 0.2, 1.5, 6, 0.05))
s('nature-night',     insects_sound([3800, 4200, 3500], [16, 18, 14], 400, 0.08))
s('nature-cicadas',   insects_sound([4000, 4400, 3800], [40, 38, 42], 600, 0.06))
s('nature-owl',       birds_sound(400, 0.15, 260, 420, 3.0, 6.0, 2, 0.07))
s('nature-frogs',     birds_sound(450, 0.14, 260, 360, 0.4, 1.8, 3, 0.06))
s('nature-crickets',  insects_sound([3600, 4000, 4200], [14, 16, 15], 350, 0.07))
# 蜜蜂：锯齿波 + 低频颤动
bee_osc = [math.sin(2*math.pi*(240+5*math.sin(2*math.pi*0.5*i/SR))*i/SR)*0.06 for i in range(N)]
bee_base = gain(bp(pink(), 400, 1000), 0.15)
s('nature-bees',      seamless(norm(mix_w([(bee_osc,0.55),(bee_base,0.45)]))))
s('nature-morning',   birds_sound(500, 0.18, 1500, 4500, 0.15, 1.2, 5, 0.048))
s('nature-jungle',    birds_sound(700, 0.22, 1200, 6000, 0.1, 0.8, 7, 0.052))

# ── 火焰类 6款 ───────────────────────────────
print('\n🔥  火焰类 (6款)')
s('fire-campfire',  fire_sound(200, 0.55, 800,  0.05))
s('fire-fireplace', fire_sound(150, 0.60, 1200, 0.04))
s('fire-candle',    fire_sound(300, 0.32, 2000, 0.018))
s('fire-woodstove', fire_sound(120, 0.65, 600,  0.06))
s('fire-charcoal',  fire_sound(180, 0.50, 500,  0.07))
s('fire-bonfire',   fire_sound(140, 0.70, 400,  0.08))

# ── 室内环境类 10款 ──────────────────────────
print('\n🏙  室内环境类 (10款)')
def room_sound(lv=0.25, fc=400, hum_f=0.0, hum_g=0.0):
    base = gain(lp(bp(pink(), 100, fc), fc*2), lv)
    if hum_f > 0:
        h  = gain(sine(hum_f),  hum_g)
        h2 = gain(sine(hum_f*2), hum_g*0.5)
        base = mix_w([(base,0.65),(h,0.2),(h2,0.15)])
    return seamless(norm(base))

s('room-cafe',      room_sound(0.55, 450))
s('room-library',   room_sound(0.10, 300))
s('room-office',    room_sound(0.18, 350, 60,  0.025))
s('room-restaurant',room_sound(0.65, 500))
s('room-market',    room_sound(0.80, 560))
s('room-classroom', room_sound(0.35, 380))
s('room-citynight', room_sound(0.15, 250, 50,  0.030))
s('room-temple',    room_sound(0.06, 200, 55,  0.020))
s('room-church',    seamless(norm(mix_w([(gain(lp(bp(pink(),80,160),300),0.08),0.45),
                                         (gain(lp(brown(),200),0.30),0.40),
                                         (gain(sine(48),0.04),0.15)]))))
s('room-empty',     room_sound(0.04, 180, 60,  0.028))

# ── 噪音类 8款 ───────────────────────────────
print('\n〰  噪音类 (8款)')
s('noise-white',  seamless(norm(white())))
s('noise-pink',   seamless(norm(pink())))
s('noise-brown',  seamless(norm(lp(brown(), 600))))
s('noise-blue',   seamless(norm(blue())))
s('noise-violet', seamless(norm(violet())))
s('noise-grey',   seamless(norm(bp(pink(), 800, 1200))))
s('noise-green',  seamless(norm(bp(pink(), 300, 700))))
s('noise-fan',    seamless(norm(bp(pink(), 200, 500))))

# ── 双耳节拍 8款（立体声） ────────────────────
print('\n🎧  双耳节拍 (8款，立体声，请戴耳机)')
s('binaural-delta1',  binaural_sound(80,  1),  stereo=True)
s('binaural-delta2',  binaural_sound(100, 2),  stereo=True)
s('binaural-theta4',  binaural_sound(100, 4),  stereo=True)
s('binaural-theta6',  binaural_sound(100, 6),  stereo=True)
s('binaural-alpha8',  binaural_sound(100, 8),  stereo=True)
s('binaural-alpha10', binaural_sound(100, 10), stereo=True)
s('binaural-beta14',  binaural_sound(100, 14), stereo=True)
s('binaural-gamma40', binaural_sound(100, 40), stereo=True)

# ── 音调冥想类 10款 ──────────────────────────
print('\n🎵  音调冥想类 (10款)')
s('tone-432',     tone_sound([(432,0.30),(864,0.12),(1296,0.06)], 400, 0.06))
s('tone-528',     tone_sound([(528,0.30),(1056,0.12)],            500, 0.06))
s('tone-639',     tone_sound([(639,0.28),(1278,0.10)],            600, 0.05))
s('tone-741',     tone_sound([(741,0.25)],                        700, 0.05))
# OM 冥想：136Hz基频 + 泛音
om = tone_sound([(136,0.30),(272,0.15),(408,0.08),(544,0.04)], 200, 0.08)
s('tone-om',      seamless(norm(mix_w([(om,0.82),(gain(lp(brown(),200),0.25),0.18)]))))
s('tone-bowl432', bowl_sound(432, (1,2.756,5.404), 0.9997))
s('tone-bowl528', bowl_sound(528, (1,2.756,5.404), 0.9998))
s('tone-crystal', bowl_sound(528, (1,3.011,6.200), 0.9998))
# 风铃
wc = list(gain(bp(pink(), 600, 1500), 0.10))
t  = int(SR * 0.4)
while t < N:
    t += int(SR * (1.0 + random.random() * 3.0))
    if t < N:
        f = 1200 + random.random() * 3000
        for k in range(min(int(SR * 1.5), N - t)):
            wc[t + k] += math.sin(2*math.pi*f*k/SR) * math.exp(-k/(SR*0.5)) * 0.08
s('tone-windchime', seamless(norm(wc)))
# 轻柔钢琴
piano = list(gain(lp(pink(), 300), 0.05))
notes_hz = [261.63, 293.66, 329.63, 349.23, 392.00, 440.00]
t = int(SR * 0.5)
while t < N:
    t += int(SR * (0.8 + random.random() * 2.5))
    if t < N:
        f = random.choice(notes_hz) * random.choice([1, 2])
        for k in range(min(int(SR * 1.2), N - t)):
            piano[t + k] += math.sin(2*math.pi*f*k/SR) * math.exp(-k/(SR*0.65)) * 0.028
s('tone-piano', seamless(norm(piano)))

# ── 机械交通类 6款 ───────────────────────────
print('\n🚂  机械交通类 (6款)')
s('mech-train',     mech_sound(60,  (1,2,3,4,6), 0.18, 0.42, 0.16))
s('mech-subway',    mech_sound(80,  (1,2,4),     0.16, 0.48, 0.10))
s('mech-airplane',  mech_sound(100, (1,2,3),     0.14, 0.38, 0.26))
s('mech-car',       mech_sound(90,  (1,2,3,5),   0.18, 0.38, 0.08))
s('mech-engine',    mech_sound(50,  (1,2,3),     0.24, 0.55, 0.00))
s('mech-spaceship', mech_sound(40,  (1,2),       0.18, 0.38, 0.32))

# ── 特殊环境类 10款 ──────────────────────────
print('\n🌌  特殊环境类 (10款)')
s('env-cave',       seamless(norm(gain(lp(brown(), 280), 0.60))))
# 水下：低通 + 极慢调制
uw = lp(brown(), 190)
s('env-underwater', seamless(norm([uw[i]*(0.65+0.35*math.sin(2*math.pi*0.12*i/SR)) for i in range(N)])))
# 深空
sp = tone_sound([(55,0.12),(82,0.08),(41,0.06)], 150, 0.10)
s('env-space',      sp)
s('env-spacestation', mech_sound(45, (1,2,3,4), 0.11, 0.22, 0.05))
# 地下室
bh = [math.sin(2*math.pi*50*i/SR)*0.05+math.sin(2*math.pi*100*i/SR)*0.025 for i in range(N)]
s('env-basement',   seamless(norm(mix_w([(bh,0.38),(gain(lp(brown(),200),0.28),0.62)]))))
# 沙漠
des = bp(pink(), 80, 300)
s('env-desert',     seamless(norm([des[i]*(0.25+0.75*abs(math.sin(2*math.pi*0.08*i/SR))) for i in range(N)])))
s('env-snowstorm',  seamless(norm(gain(bp(pink(), 500, 2500), 0.70))))
# 极光之夜
au = tone_sound([(60,0.10),(90,0.07),(120,0.04)], 300, 0.05)
s('env-aurora',     au)
# 远古森林
af = birds_sound(450, 0.20, 800, 2500, 1.0, 4.5, 3, 0.04)
s('env-ancient-forest', af)
# 梦境
dr = tone_sound([(64,0.08),(96,0.06),(128,0.04),(192,0.025)], 250, 0.04)
s('env-dream',      dr)

# ── 汇总 ─────────────────────────────────────
files = [f for f in os.listdir(OUT) if f.endswith('.wav')]
print(f'\n{"═"*50}')
print(f'✅  共生成 {len(files)} 个 WAV 音频文件')
print(f'📦  总大小: {total/1024/1024:.1f} MB')
print(f'📁  保存目录: {os.path.abspath(OUT)}/')
print(f'{"═"*50}\n')
