/**
 * 眠境 Audio Engine v5 — 纯 Web Audio API 实时合成
 *
 * 零文件依赖：所有声音在浏览器中用 JavaScript 实时生成
 * 算法与 generate_sounds.py 完全对应
 * 兼容：iOS Safari 14.5+ / Android Chrome / 桌面浏览器
 */
class AudioEngine {
  constructor() {
    this._ctx         = null;
    this._masterGain  = null;
    this._nodes       = {};   // { id: { source, gainNode } }
    this._gainValues  = {};   // { id: 0-1 }
    this._bufferCache = {};   // { id: AudioBuffer }
    this.masterVol    = 0.7;
    this._fadeTimer   = null;
  }

  // ── AudioContext 管理 ─────────────────────────────────────
  _ctx_get() {
    if (!this._ctx) {
      this._ctx = new (window.AudioContext || window.webkitAudioContext)();
      this._masterGain = this._ctx.createGain();
      this._masterGain.gain.value = this.masterVol;
      this._masterGain.connect(this._ctx.destination);
    }
    return this._ctx;
  }

  async _resume() {
    const ctx = this._ctx_get();
    if (ctx.state === 'suspended') await ctx.resume();
  }

  // ── DSP 工具 ─────────────────────────────────────────────
  static _norm(d, target = 0.88) {
    let pk = 0;
    for (let i = 0; i < d.length; i++) if (Math.abs(d[i]) > pk) pk = Math.abs(d[i]);
    if (pk < 1e-9) return;
    const f = target / pk;
    for (let i = 0; i < d.length; i++) d[i] *= f;
  }

  static _lp(d, fc, SR) {
    const a = (1 / SR) / (1 / (2 * Math.PI * fc) + 1 / SR);
    let v = d[0];
    for (let i = 0; i < d.length; i++) { v += a * (d[i] - v); d[i] = v; }
  }

  static _hp(d, fc, SR) {
    const rc = 1 / (2 * Math.PI * fc), dt = 1 / SR, a = rc / (rc + dt);
    let pi = d[0], po = 0;
    for (let i = 0; i < d.length; i++) {
      const v = a * (po + d[i] - pi); pi = d[i]; po = v; d[i] = v;
    }
  }

  static _bp(d, lo, hi, SR) { AudioEngine._lp(d, hi, SR); AudioEngine._hp(d, lo, SR); }

  static _gain(d, g) { for (let i = 0; i < d.length; i++) d[i] *= g; }

  static _seamless(d, SR, ms = 80) {
    const fn = Math.floor(SR * ms / 1000), N = d.length;
    for (let i = 0; i < fn; i++) {
      const a = i / fn;
      d[i] = d[i] * a + d[N - fn + i] * (1 - a);
    }
  }

  // ── 噪声生成器 ───────────────────────────────────────────
  static _white(N) {
    const d = new Float32Array(N);
    for (let i = 0; i < N; i++) d[i] = Math.random() * 2 - 1;
    return d;
  }

  static _pink(N) {
    const d = new Float32Array(N);
    let b0=0,b1=0,b2=0,b3=0,b4=0,b5=0,b6=0;
    for (let i = 0; i < N; i++) {
      const w = Math.random() * 2 - 1;
      b0 = 0.99886*b0 + w*0.0555179;
      b1 = 0.99332*b1 + w*0.0750759;
      b2 = 0.96900*b2 + w*0.1538520;
      b3 = 0.86650*b3 + w*0.3104856;
      b4 = 0.55000*b4 + w*0.5329522;
      b5 = -0.7616*b5 - w*0.0168980;
      d[i] = (b0+b1+b2+b3+b4+b5+b6+w*0.5362) * 0.11;
      b6 = w * 0.115926;
    }
    return d;
  }

  static _brown(N) {
    const d = new Float32Array(N);
    let last = 0;
    for (let i = 0; i < N; i++) {
      const w = Math.random() * 2 - 1;
      last = (last + 0.02 * w) / 1.02;
      d[i] = last * 3.5;
    }
    return d;
  }

  static _blue(N) {
    const d = new Float32Array(N); let prev = 0;
    for (let i = 0; i < N; i++) {
      const w = Math.random() * 2 - 1;
      d[i] = (w - prev) * 0.5; prev = w;
    }
    return d;
  }

  static _violet(N) {
    const d = new Float32Array(N); let p1=0, p2=0;
    for (let i = 0; i < N; i++) {
      const w = Math.random() * 2 - 1;
      d[i] = (w - 2*p1 + p2) * 0.25; p2 = p1; p1 = w;
    }
    return d;
  }

  // ── 复合声音合成器 ───────────────────────────────────────
  static _makeRain(SR, N, { hpFc=1200, lpFc=8000, dropRate=0.15,
      dropFmin=800, dropFmax=2500, thunderG=0, windG=0 } = {}) {
    const base = AudioEngine._white(N);
    AudioEngine._lp(base, lpFc, SR);
    AudioEngine._hp(base, hpFc, SR);
    AudioEngine._gain(base, 0.55);

    let t = 0;
    while (t < N) {
      const gap = Math.floor(SR * (0.01 + Math.random() * dropRate));
      t += gap;
      if (t < N) {
        const f = dropFmin + Math.random() * (dropFmax - dropFmin);
        const len = Math.min(Math.floor(SR * 0.08), N - t);
        for (let k = 0; k < len; k++) {
          base[t+k] += Math.sin(2*Math.PI*f*k/SR) * Math.exp(-k/(SR*0.02)) * 0.022;
        }
      }
    }
    if (thunderG > 0) {
      const thr = AudioEngine._brown(N); AudioEngine._lp(thr, 180, SR);
      for (let i = 0; i < N; i++)
        base[i] = base[i]*(1-thunderG*0.4) + thr[i]*thunderG*0.4;
    }
    if (windG > 0) {
      const w = AudioEngine._pink(N); AudioEngine._bp(w, 200, 600, SR);
      for (let i = 0; i < N; i++)
        base[i] = base[i]*(1-windG) + w[i]*windG;
    }
    AudioEngine._seamless(base, SR);
    AudioEngine._norm(base);
    return base;
  }

  static _makeFire(SR, N, { droneFc=200, droneG=0.55, crackleFreq=800, crackleG=0.05 } = {}) {
    const base = AudioEngine._brown(N);
    AudioEngine._lp(base, droneFc, SR);
    AudioEngine._gain(base, droneG);

    let t = 0;
    while (t < N) {
      const delay = Math.floor(SR * (0.05 + Math.random() * crackleFreq / 8000));
      t += delay;
      if (t < N) {
        const f = 80 + Math.random() * 200;
        const len = Math.min(Math.floor(SR * 0.12), N - t);
        for (let k = 0; k < len; k++) {
          base[t+k] += Math.sin(2*Math.PI*f*k/SR) * Math.exp(-k/(SR*0.025))
            * crackleG * (0.5 + Math.random() * 0.5);
        }
      }
    }
    AudioEngine._seamless(base, SR);
    AudioEngine._norm(base);
    return base;
  }

  static _makeWind(SR, N, { bpLo=250, bpHi=800, gustPeriod=4.0, gustVar=3.0 } = {}) {
    const s = AudioEngine._pink(N);
    AudioEngine._bp(s, bpLo, bpHi, SR);
    let t = 0, cur = 0.2, target = 0.5;
    for (let i = 0; i < N; i++) {
      if (t <= 0) {
        target = 0.1 + Math.random() * 0.85;
        t = Math.floor(SR * (gustPeriod + Math.random() * gustVar));
      }
      cur = cur + (target - cur) / Math.max(t, 1) * 80;
      cur = Math.max(0.05, Math.min(1.0, cur));
      s[i] *= cur; t--;
    }
    AudioEngine._seamless(s, SR);
    AudioEngine._norm(s);
    return s;
  }

  static _makeBirds(SR, N, {
      windFc=600, windG=0.18, birdLo=1800, birdHi=3500,
      gapLo=0.8, gapHi=3.0, nNotes=4, chirpG=0.045 } = {}) {
    const base = AudioEngine._pink(N);
    AudioEngine._bp(base, 200, windFc, SR);
    AudioEngine._gain(base, windG);

    let t = Math.floor(SR * 0.3);
    while (t < N) {
      const gap = Math.floor(SR * (gapLo + Math.random() * (gapHi - gapLo)));
      t += gap;
      if (t < N) {
        const bfreq = birdLo + Math.random() * (birdHi - birdLo);
        const nn = 1 + Math.floor(Math.random() * nNotes);
        for (let j = 0; j < nn; j++) {
          const st = t + Math.floor(j * SR * (0.1 + Math.random() * 0.07));
          if (st < N) {
            const f2 = bfreq + Math.random() * 400;
            const len = Math.min(Math.floor(SR * 0.22), N - st);
            for (let k = 0; k < len; k++) {
              base[st+k] += Math.sin(2*Math.PI*f2*k/SR) * Math.exp(-k/(SR*0.07)) * chirpG;
            }
          }
        }
      }
    }
    AudioEngine._seamless(base, SR);
    AudioEngine._norm(base);
    return base;
  }

  static _makeInsects(SR, N, { freqs=[3800,4200,3500], lfoFreqs=[16,18,14], windFc=400, windG=0.1 } = {}) {
    const base = AudioEngine._pink(N);
    AudioEngine._bp(base, 150, windFc, SR);
    AudioEngine._gain(base, windG);

    const osc = new Float32Array(N);
    for (let fi = 0; fi < freqs.length; fi++) {
      const freq = freqs[fi], lfoF = lfoFreqs[fi], g = 0.04;
      for (let i = 0; i < N; i++) {
        const lfo = 0.5 + 0.5 * Math.sin(2*Math.PI*lfoF*i/SR);
        osc[i] += Math.sin(2*Math.PI*freq*i/SR) * g * lfo;
      }
    }
    for (let i = 0; i < N; i++) base[i] = base[i]*0.25 + osc[i]*0.75;
    AudioEngine._seamless(base, SR);
    AudioEngine._norm(base);
    return base;
  }

  static _makeRoom(SR, N, { lv=0.25, fc=400, humF=0, humG=0 } = {}) {
    const base = AudioEngine._pink(N);
    AudioEngine._bp(base, 100, fc, SR);
    AudioEngine._lp(base, fc*2, SR);
    AudioEngine._gain(base, lv);

    if (humF > 0) {
      const h1 = new Float32Array(N), h2 = new Float32Array(N);
      for (let i = 0; i < N; i++) {
        h1[i] = Math.sin(2*Math.PI*humF*i/SR) * humG;
        h2[i] = Math.sin(2*Math.PI*humF*2*i/SR) * humG * 0.5;
      }
      for (let i = 0; i < N; i++) base[i] = base[i]*0.65 + h1[i]*0.2 + h2[i]*0.15;
    }
    AudioEngine._seamless(base, SR);
    AudioEngine._norm(base);
    return base;
  }

  static _makeTone(SR, N, freqAmps, noiseFc=500, noiseG=0.06) {
    const result = new Float32Array(N);
    for (const [freq, amp] of freqAmps) {
      for (let i = 0; i < N; i++) {
        const vib = 1 + 0.003 * Math.sin(2*Math.PI*5*i/SR);
        result[i] += Math.sin(2*Math.PI*freq*vib*i/SR) * amp;
      }
    }
    const nb = AudioEngine._pink(N);
    AudioEngine._lp(nb, noiseFc, SR);
    AudioEngine._gain(nb, noiseG);
    for (let i = 0; i < N; i++) result[i] = result[i]*0.88 + nb[i]*0.12;
    AudioEngine._seamless(result, SR);
    AudioEngine._norm(result);
    return result;
  }

  static _makeBowl(SR, N, freq, harmonics=[1,2.756,5.404], decay=0.9998) {
    const result = new Float32Array(N);
    const amps = [0.35, 0.18, 0.08];
    for (let hi = 0; hi < harmonics.length; hi++) {
      const f = freq * harmonics[hi], a = amps[hi];
      for (let i = 0; i < N; i++)
        result[i] += Math.sin(2*Math.PI*f*i/SR) * a * Math.pow(decay, i);
    }
    const nb = AudioEngine._pink(N);
    AudioEngine._lp(nb, 400, SR);
    AudioEngine._gain(nb, 0.04);
    for (let i = 0; i < N; i++) result[i] = result[i]*0.88 + nb[i]*0.12;
    AudioEngine._seamless(result, SR);
    AudioEngine._norm(result);
    return result;
  }

  static _makeMech(SR, N, { baseFreq=80, harmonics=[1,2,3,4], droneG=0.2, rumbleG=0.35, wooshG=0 } = {}) {
    const rumble = AudioEngine._brown(N);
    AudioEngine._lp(rumble, 300, SR);
    AudioEngine._gain(rumble, rumbleG);

    const drone = new Float32Array(N);
    harmonics.forEach((h, k) => {
      const f = baseFreq * h;
      for (let i = 0; i < N; i++)
        drone[i] += Math.sin(2*Math.PI*f*i/SR) * droneG / (k+1);
    });
    const result = new Float32Array(N);
    for (let i = 0; i < N; i++) result[i] = rumble[i]*0.5 + drone[i]*0.5;
    if (wooshG > 0) {
      const w = AudioEngine._pink(N);
      AudioEngine._bp(w, 700, 1800, SR);
      AudioEngine._gain(w, wooshG);
      for (let i = 0; i < N; i++) result[i] = result[i]*0.72 + w[i]*0.28;
    }
    AudioEngine._seamless(result, SR);
    AudioEngine._norm(result);
    return result;
  }

  // ── 所有98个声音的 Buffer 生成 ───────────────────────────
  _generateBuffer(id) {
    if (this._bufferCache[id]) return this._bufferCache[id];
    const ctx = this._ctx_get();
    const SR = ctx.sampleRate;
    const DUR = 8;
    const N = Math.floor(SR * DUR);
    const AE = AudioEngine;

    let mono = null, leftCh = null, rightCh = null;

    switch (id) {
      // ── 雨声 12款 ──────────────────────────────────────
      case 'rain-light':     mono = AE._makeRain(SR,N,{hpFc:2400,lpFc:5000,dropRate:0.08,dropFmin:1200,dropFmax:3200}); break;
      case 'rain-medium':    mono = AE._makeRain(SR,N,{hpFc:1200,lpFc:8000,dropRate:0.18,dropFmin:800,dropFmax:2500}); break;
      case 'rain-heavy':     mono = AE._makeRain(SR,N,{hpFc:600,lpFc:12000,dropRate:0.35,dropFmin:400,dropFmax:2000,thunderG:0.15}); break;
      case 'rain-storm':     mono = AE._makeRain(SR,N,{hpFc:400,lpFc:14000,dropRate:0.55,dropFmin:300,dropFmax:1500,thunderG:0.35,windG:0.25}); break;
      case 'rain-thunder':   mono = AE._makeRain(SR,N,{hpFc:800,lpFc:10000,dropRate:0.25,dropFmin:600,dropFmax:2000,thunderG:0.50}); break;
      case 'rain-drip':      mono = AE._makeRain(SR,N,{hpFc:3000,lpFc:4500,dropRate:0.03,dropFmin:1600,dropFmax:4000}); break;
      case 'rain-window':    mono = AE._makeRain(SR,N,{hpFc:2000,lpFc:6000,dropRate:0.07,dropFmin:1000,dropFmax:2800}); break;
      case 'rain-tropical':  mono = AE._makeRain(SR,N,{hpFc:500,lpFc:16000,dropRate:0.65,dropFmin:200,dropFmax:2200,windG:0.2}); break;
      case 'rain-mountain':  mono = AE._makeRain(SR,N,{hpFc:1600,lpFc:7000,dropRate:0.16,dropFmin:900,dropFmax:2800,windG:0.15}); break;
      case 'rain-umbrella':  mono = AE._makeRain(SR,N,{hpFc:3000,lpFc:5000,dropRate:0.08,dropFmin:2000,dropFmax:5000}); break;
      case 'rain-afterrain': mono = AE._makeRain(SR,N,{hpFc:2800,lpFc:4000,dropRate:0.03,dropFmin:1600,dropFmax:3800}); break;
      case 'rain-sleet':     mono = AE._makeRain(SR,N,{hpFc:3500,lpFc:6000,dropRate:0.06,dropFmin:2500,dropFmax:6000}); break;

      // ── 水声 10款 ──────────────────────────────────────
      case 'water-ocean': {
        const p = AE._pink(N); AE._lp(p, 1200, SR);
        for (let i = 0; i < N; i++) p[i] *= (0.5+0.5*Math.sin(2*Math.PI*i/(SR*6)));
        AE._seamless(p, SR); AE._norm(p); mono = p; break;
      }
      case 'water-shore': {
        const p = AE._pink(N); AE._lp(p, 900, SR);
        for (let i = 0; i < N; i++) p[i] *= (0.45+0.55*Math.sin(2*Math.PI*i/(SR*7.5)));
        AE._seamless(p, SR); AE._norm(p); mono = p; break;
      }
      case 'water-stream': {
        const d = AE._white(N); AE._bp(d, 800, 3000, SR);
        AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'water-waterfall': {
        const d = AE._white(N); AE._lp(d, 6000, SR); AE._gain(d, 0.7);
        AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'water-brook': {
        const d = AE._pink(N); AE._bp(d, 600, 2500, SR);
        AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'water-lake': {
        const p = AE._pink(N); AE._lp(p, 800, SR);
        for (let i = 0; i < N; i++) p[i] *= (0.3+0.7*Math.abs(Math.sin(2*Math.PI*i/(SR*9))));
        AE._seamless(p, SR); AE._norm(p); mono = p; break;
      }
      case 'water-drops':     mono = AE._makeRain(SR,N,{hpFc:3500,lpFc:4500,dropRate:0.03,dropFmin:1800,dropFmax:4500}); break;
      case 'water-hotspring': {
        const d = AE._brown(N); AE._lp(d, 600, SR); AE._gain(d, 0.6);
        AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'water-fountain': {
        const d = AE._white(N); AE._bp(d, 1200, 4000, SR);
        AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'water-pipe': {
        const d = AE._brown(N); AE._lp(d, 380, SR); AE._gain(d, 0.6);
        AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }

      // ── 风声 8款 ───────────────────────────────────────
      case 'wind-gentle':   mono = AE._makeWind(SR,N,{bpLo:200,bpHi:600,gustPeriod:5,gustVar:4}); break;
      case 'wind-gust':     mono = AE._makeWind(SR,N,{bpLo:300,bpHi:900,gustPeriod:3,gustVar:2}); break;
      case 'wind-tunnel':   mono = AE._makeWind(SR,N,{bpLo:150,bpHi:500,gustPeriod:8,gustVar:2}); break;
      case 'wind-north':    mono = AE._makeWind(SR,N,{bpLo:180,bpHi:700,gustPeriod:2.5,gustVar:1.5}); break;
      case 'wind-bamboo':   mono = AE._makeWind(SR,N,{bpLo:500,bpHi:1500,gustPeriod:4,gustVar:3}); break;
      case 'wind-desert':   mono = AE._makeWind(SR,N,{bpLo:120,bpHi:400,gustPeriod:8,gustVar:6}); break;
      case 'wind-mountain': mono = AE._makeWind(SR,N,{bpLo:250,bpHi:800,gustPeriod:4,gustVar:3}); break;
      case 'wind-sea':      mono = AE._makeWind(SR,N,{bpLo:180,bpHi:600,gustPeriod:7,gustVar:4}); break;

      // ── 自然 10款 ──────────────────────────────────────
      case 'nature-forest':  mono = AE._makeBirds(SR,N,{windFc:600,windG:0.2,birdLo:1800,birdHi:3500,gapLo:0.8,gapHi:3.5,nNotes:4,chirpG:0.04}); break;
      case 'nature-birds':   mono = AE._makeBirds(SR,N,{windFc:500,windG:0.12,birdLo:2000,birdHi:5000,gapLo:0.2,gapHi:1.5,nNotes:6,chirpG:0.05}); break;
      case 'nature-night':   mono = AE._makeInsects(SR,N,{freqs:[3800,4200,3500],lfoFreqs:[16,18,14],windFc:400,windG:0.08}); break;
      case 'nature-cicadas': mono = AE._makeInsects(SR,N,{freqs:[4000,4400,3800],lfoFreqs:[40,38,42],windFc:600,windG:0.06}); break;
      case 'nature-owl':     mono = AE._makeBirds(SR,N,{windFc:400,windG:0.15,birdLo:260,birdHi:420,gapLo:3.0,gapHi:6.0,nNotes:2,chirpG:0.07}); break;
      case 'nature-frogs':   mono = AE._makeBirds(SR,N,{windFc:450,windG:0.14,birdLo:260,birdHi:360,gapLo:0.4,gapHi:1.8,nNotes:3,chirpG:0.06}); break;
      case 'nature-crickets': mono = AE._makeInsects(SR,N,{freqs:[3600,4000,4200],lfoFreqs:[14,16,15],windFc:350,windG:0.07}); break;
      case 'nature-bees': {
        const osc = new Float32Array(N);
        for (let i = 0; i < N; i++)
          osc[i] = Math.sin(2*Math.PI*(240+5*Math.sin(2*Math.PI*0.5*i/SR))*i/SR)*0.06;
        const base = AE._pink(N); AE._bp(base, 400, 1000, SR); AE._gain(base, 0.15);
        for (let i = 0; i < N; i++) osc[i] = osc[i]*0.55 + base[i]*0.45;
        AE._seamless(osc, SR); AE._norm(osc); mono = osc; break;
      }
      case 'nature-morning': mono = AE._makeBirds(SR,N,{windFc:500,windG:0.18,birdLo:1500,birdHi:4500,gapLo:0.15,gapHi:1.2,nNotes:5,chirpG:0.048}); break;
      case 'nature-jungle':  mono = AE._makeBirds(SR,N,{windFc:700,windG:0.22,birdLo:1200,birdHi:6000,gapLo:0.1,gapHi:0.8,nNotes:7,chirpG:0.052}); break;

      // ── 火焰 6款 ───────────────────────────────────────
      case 'fire-campfire':  mono = AE._makeFire(SR,N,{droneFc:200,droneG:0.55,crackleFreq:800,crackleG:0.05}); break;
      case 'fire-fireplace': mono = AE._makeFire(SR,N,{droneFc:150,droneG:0.60,crackleFreq:1200,crackleG:0.04}); break;
      case 'fire-candle':    mono = AE._makeFire(SR,N,{droneFc:300,droneG:0.32,crackleFreq:2000,crackleG:0.018}); break;
      case 'fire-woodstove': mono = AE._makeFire(SR,N,{droneFc:120,droneG:0.65,crackleFreq:600,crackleG:0.06}); break;
      case 'fire-charcoal':  mono = AE._makeFire(SR,N,{droneFc:180,droneG:0.50,crackleFreq:500,crackleG:0.07}); break;
      case 'fire-bonfire':   mono = AE._makeFire(SR,N,{droneFc:140,droneG:0.70,crackleFreq:400,crackleG:0.08}); break;

      // ── 室内 10款 ──────────────────────────────────────
      case 'room-cafe':       mono = AE._makeRoom(SR,N,{lv:0.55,fc:450}); break;
      case 'room-library':    mono = AE._makeRoom(SR,N,{lv:0.10,fc:300}); break;
      case 'room-office':     mono = AE._makeRoom(SR,N,{lv:0.18,fc:350,humF:60,humG:0.025}); break;
      case 'room-restaurant': mono = AE._makeRoom(SR,N,{lv:0.65,fc:500}); break;
      case 'room-market':     mono = AE._makeRoom(SR,N,{lv:0.80,fc:560}); break;
      case 'room-classroom':  mono = AE._makeRoom(SR,N,{lv:0.35,fc:380}); break;
      case 'room-citynight':  mono = AE._makeRoom(SR,N,{lv:0.15,fc:250,humF:50,humG:0.030}); break;
      case 'room-temple':     mono = AE._makeRoom(SR,N,{lv:0.06,fc:200,humF:55,humG:0.020}); break;
      case 'room-church': {
        const d1 = AE._pink(N); AE._bp(d1, 80, 160, SR); AE._lp(d1, 300, SR); AE._gain(d1, 0.08);
        const d2 = AE._brown(N); AE._lp(d2, 200, SR); AE._gain(d2, 0.30);
        const hum = new Float32Array(N);
        for (let i = 0; i < N; i++) hum[i] = Math.sin(2*Math.PI*48*i/SR)*0.04;
        for (let i = 0; i < N; i++) d1[i] = d1[i]*0.45 + d2[i]*0.40 + hum[i]*0.15;
        AE._seamless(d1, SR); AE._norm(d1); mono = d1; break;
      }
      case 'room-empty':      mono = AE._makeRoom(SR,N,{lv:0.04,fc:180,humF:60,humG:0.028}); break;

      // ── 噪音 8款 ───────────────────────────────────────
      case 'noise-white': {
        const d = AE._white(N); AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'noise-pink': {
        const d = AE._pink(N); AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'noise-brown': {
        const d = AE._brown(N); AE._lp(d, 600, SR); AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'noise-blue': {
        const d = AE._blue(N); AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'noise-violet': {
        const d = AE._violet(N); AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'noise-grey': {
        const d = AE._pink(N); AE._bp(d, 800, 1200, SR); AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'noise-green': {
        const d = AE._pink(N); AE._bp(d, 300, 700, SR); AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'noise-fan': {
        const d = AE._pink(N); AE._bp(d, 200, 500, SR); AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }

      // ── 双耳节拍 8款（立体声） ─────────────────────────
      case 'binaural-delta1':  { const r = AE._makeBinaural(SR,N,80,1);  leftCh=r[0]; rightCh=r[1]; break; }
      case 'binaural-delta2':  { const r = AE._makeBinaural(SR,N,100,2); leftCh=r[0]; rightCh=r[1]; break; }
      case 'binaural-theta4':  { const r = AE._makeBinaural(SR,N,100,4); leftCh=r[0]; rightCh=r[1]; break; }
      case 'binaural-theta6':  { const r = AE._makeBinaural(SR,N,100,6); leftCh=r[0]; rightCh=r[1]; break; }
      case 'binaural-alpha8':  { const r = AE._makeBinaural(SR,N,100,8); leftCh=r[0]; rightCh=r[1]; break; }
      case 'binaural-alpha10': { const r = AE._makeBinaural(SR,N,100,10);leftCh=r[0]; rightCh=r[1]; break; }
      case 'binaural-beta14':  { const r = AE._makeBinaural(SR,N,100,14);leftCh=r[0]; rightCh=r[1]; break; }
      case 'binaural-gamma40': { const r = AE._makeBinaural(SR,N,100,40);leftCh=r[0]; rightCh=r[1]; break; }

      // ── 音调冥想 10款 ──────────────────────────────────
      case 'tone-432':     mono = AE._makeTone(SR,N,[[432,.30],[864,.12],[1296,.06]],400,.06); break;
      case 'tone-528':     mono = AE._makeTone(SR,N,[[528,.30],[1056,.12]],500,.06); break;
      case 'tone-639':     mono = AE._makeTone(SR,N,[[639,.28],[1278,.10]],600,.05); break;
      case 'tone-741':     mono = AE._makeTone(SR,N,[[741,.25]],700,.05); break;
      case 'tone-om': {
        const om = AE._makeTone(SR,N,[[136,.30],[272,.15],[408,.08],[544,.04]],200,.08);
        const br = AE._brown(N); AE._lp(br, 200, SR); AE._gain(br, 0.25);
        for (let i = 0; i < N; i++) om[i] = om[i]*0.82 + br[i]*0.18;
        AE._seamless(om, SR); AE._norm(om); mono = om; break;
      }
      case 'tone-bowl432':  mono = AE._makeBowl(SR,N,432,[1,2.756,5.404],0.9997); break;
      case 'tone-bowl528':  mono = AE._makeBowl(SR,N,528,[1,2.756,5.404],0.9998); break;
      case 'tone-crystal':  mono = AE._makeBowl(SR,N,528,[1,3.011,6.200],0.9998); break;
      case 'tone-windchime': {
        const wc = AE._pink(N); AE._bp(wc, 600, 1500, SR); AE._gain(wc, 0.10);
        let t = Math.floor(SR*0.4);
        while (t < N) {
          t += Math.floor(SR*(1.0+Math.random()*3.0));
          if (t < N) {
            const f = 1200 + Math.random()*3000;
            const len = Math.min(Math.floor(SR*1.5), N-t);
            for (let k = 0; k < len; k++)
              wc[t+k] += Math.sin(2*Math.PI*f*k/SR)*Math.exp(-k/(SR*0.5))*0.08;
          }
        }
        AE._seamless(wc, SR); AE._norm(wc); mono = wc; break;
      }
      case 'tone-piano': {
        const piano = AE._pink(N); AE._lp(piano, 300, SR); AE._gain(piano, 0.05);
        const notes = [261.63,293.66,329.63,349.23,392.00,440.00];
        let t = Math.floor(SR*0.5);
        while (t < N) {
          t += Math.floor(SR*(0.8+Math.random()*2.5));
          if (t < N) {
            const f = notes[Math.floor(Math.random()*notes.length)] * (Math.random()<0.5?1:2);
            const len = Math.min(Math.floor(SR*1.2), N-t);
            for (let k = 0; k < len; k++)
              piano[t+k] += Math.sin(2*Math.PI*f*k/SR)*Math.exp(-k/(SR*0.65))*0.028;
          }
        }
        AE._seamless(piano, SR); AE._norm(piano); mono = piano; break;
      }

      // ── 机械交通 6款 ───────────────────────────────────
      case 'mech-train':     mono = AE._makeMech(SR,N,{baseFreq:60,harmonics:[1,2,3,4,6],droneG:0.18,rumbleG:0.42,wooshG:0.16}); break;
      case 'mech-subway':    mono = AE._makeMech(SR,N,{baseFreq:80,harmonics:[1,2,4],droneG:0.16,rumbleG:0.48,wooshG:0.10}); break;
      case 'mech-airplane':  mono = AE._makeMech(SR,N,{baseFreq:100,harmonics:[1,2,3],droneG:0.14,rumbleG:0.38,wooshG:0.26}); break;
      case 'mech-car':       mono = AE._makeMech(SR,N,{baseFreq:90,harmonics:[1,2,3,5],droneG:0.18,rumbleG:0.38,wooshG:0.08}); break;
      case 'mech-engine':    mono = AE._makeMech(SR,N,{baseFreq:50,harmonics:[1,2,3],droneG:0.24,rumbleG:0.55,wooshG:0}); break;
      case 'mech-spaceship': mono = AE._makeMech(SR,N,{baseFreq:40,harmonics:[1,2],droneG:0.18,rumbleG:0.38,wooshG:0.32}); break;

      // ── 特殊环境 10款 ──────────────────────────────────
      case 'env-cave': {
        const d = AE._brown(N); AE._lp(d, 280, SR); AE._gain(d, 0.60);
        AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'env-underwater': {
        const uw = AE._brown(N); AE._lp(uw, 190, SR);
        for (let i = 0; i < N; i++) uw[i] *= (0.65+0.35*Math.sin(2*Math.PI*0.12*i/SR));
        AE._seamless(uw, SR); AE._norm(uw); mono = uw; break;
      }
      case 'env-space':        mono = AE._makeTone(SR,N,[[55,.12],[82,.08],[41,.06]],150,.10); break;
      case 'env-spacestation': mono = AE._makeMech(SR,N,{baseFreq:45,harmonics:[1,2,3,4],droneG:0.11,rumbleG:0.22,wooshG:0.05}); break;
      case 'env-basement': {
        const bh = new Float32Array(N);
        for (let i = 0; i < N; i++) bh[i] = Math.sin(2*Math.PI*50*i/SR)*0.05+Math.sin(2*Math.PI*100*i/SR)*0.025;
        const br = AE._brown(N); AE._lp(br, 200, SR); AE._gain(br, 0.28);
        for (let i = 0; i < N; i++) bh[i] = bh[i]*0.38 + br[i]*0.62;
        AE._seamless(bh, SR); AE._norm(bh); mono = bh; break;
      }
      case 'env-desert': {
        const des = AE._pink(N); AE._bp(des, 80, 300, SR);
        for (let i = 0; i < N; i++) des[i] *= (0.25+0.75*Math.abs(Math.sin(2*Math.PI*0.08*i/SR)));
        AE._seamless(des, SR); AE._norm(des); mono = des; break;
      }
      case 'env-snowstorm': {
        const d = AE._pink(N); AE._bp(d, 500, 2500, SR); AE._gain(d, 0.70);
        AE._seamless(d, SR); AE._norm(d); mono = d; break;
      }
      case 'env-aurora':          mono = AE._makeTone(SR,N,[[60,.10],[90,.07],[120,.04]],300,.05); break;
      case 'env-ancient-forest':  mono = AE._makeBirds(SR,N,{windFc:450,windG:0.20,birdLo:800,birdHi:2500,gapLo:1.0,gapHi:4.5,nNotes:3,chirpG:0.04}); break;
      case 'env-dream':           mono = AE._makeTone(SR,N,[[64,.08],[96,.06],[128,.04],[192,.025]],250,.04); break;

      default:
        console.warn('[眠境] 未知声音ID:', id);
        return null;
    }

    let buffer;
    if (leftCh && rightCh) {
      buffer = ctx.createBuffer(2, N, SR);
      buffer.copyToChannel(leftCh, 0);
      buffer.copyToChannel(rightCh, 1);
    } else if (mono) {
      buffer = ctx.createBuffer(1, N, SR);
      buffer.copyToChannel(mono, 0);
    } else {
      return null;
    }

    this._bufferCache[id] = buffer;
    return buffer;
  }

  static _makeBinaural(SR, N, carrier, beat) {
    const nb = AudioEngine._pink(N);
    AudioEngine._lp(nb, 500, SR);
    AudioEngine._gain(nb, 0.06);
    const L = new Float32Array(N), R = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      L[i] = Math.sin(2*Math.PI*carrier*i/SR)*0.38 + nb[i];
      R[i] = Math.sin(2*Math.PI*(carrier+beat)*i/SR)*0.38 + nb[i];
    }
    return [L, R];
  }

  // ── 公开 API ─────────────────────────────────────────────
  async play(id, vol = 0.7) {
    await this._resume();
    // 如果已在播放，先停
    if (this._nodes[id]) this.stop(id, 0);

    this._gainValues[id] = vol;
    const buf = this._generateBuffer(id);
    if (!buf) return;

    const ctx = this._ctx_get();
    const gainNode = ctx.createGain();
    gainNode.gain.value = Math.min(1, Math.max(0, vol * this.masterVol));
    gainNode.connect(this._masterGain);

    const source = ctx.createBufferSource();
    source.buffer = buf;
    source.loop = true;
    source.connect(gainNode);
    source.start();

    this._nodes[id] = { source, gainNode };
  }

  stop(id, fadeMs = 500) {
    const node = this._nodes[id];
    if (!node) return;
    delete this._nodes[id];

    if (fadeMs <= 0) {
      try { node.source.stop(); } catch(e) {}
      try { node.gainNode.disconnect(); } catch(e) {}
      return;
    }

    const ctx = this._ctx_get();
    const now = ctx.currentTime;
    node.gainNode.gain.setValueAtTime(node.gainNode.gain.value, now);
    node.gainNode.gain.linearRampToValueAtTime(0, now + fadeMs / 1000);
    setTimeout(() => {
      try { node.source.stop(); } catch(e) {}
      try { node.gainNode.disconnect(); } catch(e) {}
    }, fadeMs + 100);
  }

  stopAll(fadeMs = 600) {
    Object.keys(this._nodes).forEach(id => this.stop(id, fadeMs));
  }

  setVolume(id, vol) {
    this._gainValues[id] = vol;
    const node = this._nodes[id];
    if (node) node.gainNode.gain.value = Math.min(1, Math.max(0, vol * this.masterVol));
  }

  setMasterVolume(vol) {
    this.masterVol = Math.min(1, Math.max(0, vol));
    if (this._masterGain) this._masterGain.gain.value = this.masterVol;
  }

  /** 渐弱后全部停止（睡眠定时器） */
  fadeOutAll(durationSec) {
    if (!this._masterGain) return;
    clearInterval(this._fadeTimer);
    const ctx = this._ctx_get();
    const now = ctx.currentTime;
    const startVol = this.masterVol;
    this._masterGain.gain.setValueAtTime(startVol, now);
    this._masterGain.gain.linearRampToValueAtTime(0, now + durationSec);
    setTimeout(() => {
      this.stopAll(0);
      setTimeout(() => {
        this.masterVol = startVol;
        if (this._masterGain) this._masterGain.gain.value = startVol;
      }, 500);
    }, durationSec * 1000);
  }

  isPlaying(id)  { return !!this._nodes[id]; }
  anyPlaying()   { return Object.keys(this._nodes).length > 0; }
}

window.audioEngine = new AudioEngine();
