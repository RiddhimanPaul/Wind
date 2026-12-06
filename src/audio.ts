/**
 * Procedural ambience (Web Audio): wind that follows the gust, water lapping,
 * insects, and a low rumble when the tiger is close. Starts on first gesture.
 */
export class Ambience {
  private ctx: AudioContext | null = null;
  private windGain!: GainNode;
  private windFilter!: BiquadFilterNode;
  private lapGain!: GainNode;
  private insectGain!: GainNode;
  private insectLevel!: GainNode;
  private rumbleGain!: GainNode;
  private master!: GainNode;
  private nextPlip = 0;
  private nextChirp = 0;
  muted = false;

  start() {
    if (this.ctx) { void this.ctx.resume(); return; }
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.0;
    this.master.gain.linearRampToValueAtTime(0.8, ctx.currentTime + 3);
    this.master.connect(ctx.destination);

    const noise = (seconds: number, brown = false) => {
      const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
      const d = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
      }
      const src = ctx.createBufferSource();
      src.buffer = buf; src.loop = true; src.start();
      return src;
    };

    // wind: brown noise through a moving band-pass
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'bandpass'; this.windFilter.frequency.value = 400; this.windFilter.Q.value = 0.7;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0.05;
    noise(6, true).connect(this.windFilter).connect(this.windGain).connect(this.master);

    // water lapping: low-passed noise, slowly amplitude-modulated
    const lapF = ctx.createBiquadFilter(); lapF.type = 'lowpass'; lapF.frequency.value = 520;
    this.lapGain = ctx.createGain(); this.lapGain.gain.value = 0.0;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.35;
    const lfoAmt = ctx.createGain(); lfoAmt.gain.value = 0.05;
    lfo.connect(lfoAmt).connect(this.lapGain.gain); lfo.start();
    const lapBase = ctx.createConstantSource(); lapBase.offset.value = 0.06; lapBase.connect(this.lapGain.gain); lapBase.start();
    noise(4).connect(lapF).connect(this.lapGain).connect(this.master);

    // insects: a high shimmering drone (AM'd band of noise)
    const insF = ctx.createBiquadFilter(); insF.type = 'bandpass'; insF.frequency.value = 5200; insF.Q.value = 8;
    this.insectGain = ctx.createGain(); this.insectGain.gain.value = 0.0;
    const insL = ctx.createOscillator(); insL.frequency.value = 23;
    const insAmt = ctx.createGain(); insAmt.gain.value = 0.012;
    insL.connect(insAmt).connect(this.insectGain.gain); insL.start();
    const insBase = ctx.createConstantSource(); insBase.offset.value = 0.014; insBase.connect(this.insectGain.gain); insBase.start();
    this.insectLevel = ctx.createGain(); this.insectLevel.gain.value = 1;
    noise(3).connect(insF).connect(this.insectGain).connect(this.insectLevel).connect(this.master);

    // tiger rumble: very low filtered noise + a sub sine
    const rF = ctx.createBiquadFilter(); rF.type = 'lowpass'; rF.frequency.value = 90;
    this.rumbleGain = ctx.createGain(); this.rumbleGain.gain.value = 0;
    noise(5, true).connect(rF).connect(this.rumbleGain);
    const sub = ctx.createOscillator(); sub.frequency.value = 42; sub.type = 'sine';
    const subG = ctx.createGain(); subG.gain.value = 0.25; sub.connect(subG).connect(this.rumbleGain); sub.start();
    this.rumbleGain.connect(this.master);
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.8, this.ctx.currentTime, 0.3);
  }

  /** gust 0..1.5, tiger 0..1 (proximity / tension), dawn 0..1 */
  update(gust: number, tiger: number, dawn: number) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.windGain.gain.setTargetAtTime(0.04 + gust * 0.32, t, 0.15);
    this.windFilter.frequency.setTargetAtTime(320 + gust * 900, t, 0.2);
    this.rumbleGain.gain.setTargetAtTime(tiger * 0.5, t, 0.6);
    // insects hush when the tiger appears, lift at dawn
    const ins = Math.max(0, 1 - tiger * 0.85 + dawn * 0.3);
    this.insectLevel.gain.setTargetAtTime(ins, t, 0.8);
    if (t > this.nextChirp) { this.chirp(ins); this.nextChirp = t + 0.6 + Math.random() * 2.2; }
    if (t > this.nextPlip) { this.plip(); this.nextPlip = t + 1.5 + Math.random() * 4; }
  }

  /** soft pentatonic bell when a goal is completed (n=2: the bigger homecoming chord) */
  chime(n = 1) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const notes = n > 1 ? [523.25, 659.25, 783.99, 1046.5] : [659.25, 987.77];
    notes.forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2.01;
      const g = ctx.createGain(); const g2 = ctx.createGain(); g2.gain.value = 0.25;
      const st = t + i * 0.14;
      g.gain.setValueAtTime(0, st);
      g.gain.linearRampToValueAtTime(0.07, st + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0005, st + 2.2);
      o.connect(g); o2.connect(g2).connect(g); g.connect(this.master);
      o.start(st); o2.start(st); o.stop(st + 2.3); o2.stop(st + 2.3);
    });
  }

  private burst(seconds: number, filter: BiquadFilterType, freq: number, gain: number, q = 1, decay = 4) {
    const ctx = this.ctx;
    if (!ctx) return;
    const buf = ctx.createBuffer(1, ctx.sampleRate * seconds, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.exp(-(i / d.length) * decay);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = filter; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(this.master); src.start();
  }
  /** wooden knock when the hull hits something */
  thud() {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'triangle';
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(55, t + 0.25);
    const g = ctx.createGain(); g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    o.connect(g).connect(this.master); o.start(t); o.stop(t + 0.4);
    this.burst(0.15, 'bandpass', 900, 0.25, 2, 8);
  }
  /** a flurry of wingbeats */
  flutter(n = 12) {
    const ctx = this.ctx; if (!ctx) return;
    for (let i = 0; i < n; i++) {
      const at = Math.random() * 0.9;
      window.setTimeout(() => this.burst(0.06 + Math.random() * 0.05, 'bandpass', 1800 + Math.random() * 1800, 0.12, 1.2, 9), at * 1000);
    }
  }
  splash(k = 1) { this.burst(0.7, 'bandpass', 1400, 0.45 * k, 0.6, 5); this.burst(0.4, 'lowpass', 300, 0.3 * k, 0.7, 6); }
  growl() {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(70, t); o.frequency.linearRampToValueAtTime(52, t + 0.9);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 28; const la = ctx.createGain(); la.gain.value = 18; lfo.connect(la).connect(o.frequency);
    const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 420;
    const g = ctx.createGain(); g.gain.setValueAtTime(0.0, t); g.gain.linearRampToValueAtTime(0.28, t + 0.08); g.gain.exponentialRampToValueAtTime(0.001, t + 1.0);
    o.connect(f).connect(g).connect(this.master); o.start(t); lfo.start(t); o.stop(t + 1.05); lfo.stop(t + 1.05);
  }
  ding() {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime;
    for (const [f, d] of [[1318.5, 0], [1975.5, 0.07]] as const) {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.setValueAtTime(0, t + d); g.gain.linearRampToValueAtTime(0.06, t + d + 0.01); g.gain.exponentialRampToValueAtTime(0.0005, t + d + 0.8);
      o.connect(g).connect(this.master); o.start(t + d); o.stop(t + d + 0.85);
    }
  }

  private chirp(level: number) {
    const ctx = this.ctx!;
    if (level <= 0.05) return;
    const o = ctx.createOscillator(); o.type = 'triangle';
    const g = ctx.createGain();
    const f = 3800 + Math.random() * 2500;
    o.frequency.value = f;
    const t = ctx.currentTime;
    g.gain.value = 0;
    const n = 3 + Math.floor(Math.random() * 5);
    for (let i = 0; i < n; i++) {
      g.gain.setValueAtTime(0.0, t + i * 0.07);
      g.gain.linearRampToValueAtTime(0.012 * level, t + i * 0.07 + 0.012);
      g.gain.linearRampToValueAtTime(0.0, t + i * 0.07 + 0.05);
    }
    const pan = ctx.createStereoPanner(); pan.pan.value = Math.random() * 2 - 1;
    o.connect(g).connect(pan).connect(this.master);
    o.start(t); o.stop(t + n * 0.07 + 0.1);
  }

  private plip() {
    const ctx = this.ctx!;
    const o = ctx.createOscillator(); o.type = 'sine';
    const g = ctx.createGain();
    const t = ctx.currentTime;
    const f = 500 + Math.random() * 500;
    o.frequency.setValueAtTime(f, t);
    o.frequency.exponentialRampToValueAtTime(f * 2.2, t + 0.08);
    g.gain.setValueAtTime(0.0, t);
    g.gain.linearRampToValueAtTime(0.03, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.18);
    const pan = ctx.createStereoPanner(); pan.pan.value = Math.random() * 1.6 - 0.8;
    o.connect(g).connect(pan).connect(this.master);
    o.start(t); o.stop(t + 0.2);
  }
}
