// Procedural Web Audio API synthesizer (zero external audio files, zero 404s)

export class SoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private jetGain: GainNode | null = null;
  private jetFilter: BiquadFilterNode | null = null;
  private lastShotTime = 0;

  public unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtor = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) return;
    this.ctx = new AudioCtor();

    // Shared white noise buffer for explosions, cannons, and jet engines
    const sr = this.ctx.sampleRate;
    const len = sr * 1.5;
    const buf = this.ctx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    this.noiseBuffer = buf;

    // Continuous filtered noise bed for piloted jet / helicopter
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 180;
    filter.Q.value = 0.8;
    const gain = this.ctx.createGain();
    gain.gain.value = 0;
    src.connect(filter).connect(gain).connect(this.ctx.destination);
    src.start();
    this.jetFilter = filter;
    this.jetGain = gain;
  }

  public setMuted(m: boolean): void {
    this.muted = m;
    if (this.jetGain && m) {
      this.jetGain.gain.setTargetAtTime(0, this.ctx?.currentTime ?? 0, 0.05);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public updateEngineHum(active: boolean, isAir: boolean, throttle: number): void {
    if (!this.ctx || !this.jetGain || !this.jetFilter) return;
    const now = this.ctx.currentTime;
    if (!active || this.muted) {
      this.jetGain.gain.setTargetAtTime(0, now, 0.12);
      return;
    }
    const targetGain = isAir ? 0.04 + Math.min(throttle, 1.5) * 0.045 : 0.025 + Math.min(throttle, 1.2) * 0.025;
    const targetFreq = isAir ? 220 + throttle * 520 : 65 + throttle * 75;
    this.jetGain.gain.setTargetAtTime(targetGain, now, 0.08);
    this.jetFilter.frequency.setTargetAtTime(targetFreq, now, 0.08);
  }

  public playClick(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(280, now + 0.045);
    g.gain.setValueAtTime(0.06, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.05);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.055);
  }

  public playCannon(scale = 1, distanceFactor = 1): void {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastShotTime < 0.045) return;
    this.lastShotTime = now;
    const vol = Math.min(1, distanceFactor) * (scale > 0.8 ? 0.18 : 0.07);
    if (vol < 0.01) return;

    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'sine';
    const base = (scale > 1.2 ? 95 : scale > 0.8 ? 140 : 280) * (0.94 + Math.random() * 0.12);
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(32, now + 0.18 * Math.min(scale, 1.5));
    og.gain.setValueAtTime(vol, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.2 * Math.min(scale, 1.5));
    osc.connect(og).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.22 * Math.min(scale, 1.5));

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.value = scale > 0.8 ? 1100 : 2200;
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(vol * 0.7, now);
    ng.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    noise.connect(flt).connect(ng).connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + 0.15);
  }

  public playExplosion(scale = 1, distanceFactor = 1): void {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const vol = Math.min(1, distanceFactor) * Math.min(0.42, 0.15 + scale * 0.09);
    if (vol < 0.015) return;
    const now = this.ctx.currentTime;
    const dur = Math.min(1.4, 0.38 + scale * 0.3);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'lowpass';
    flt.frequency.setValueAtTime(scale > 1.8 ? 480 : 880, now);
    flt.frequency.exponentialRampToValueAtTime(65, now + dur);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    noise.connect(flt).connect(gain).connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + dur + 0.02);

    // Sub-bass punch
    const sub = this.ctx.createOscillator();
    const sg = this.ctx.createGain();
    sub.type = 'triangle';
    sub.frequency.setValueAtTime(75, now);
    sub.frequency.exponentialRampToValueAtTime(22, now + dur * 0.7);
    sg.gain.setValueAtTime(vol * 0.85, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.75);
    sub.connect(sg).connect(this.ctx.destination);
    sub.start(now);
    sub.stop(now + dur * 0.78);
  }

  public playMissileLaunch(scale = 1): void {
    if (this.muted || !this.ctx || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    const dur = 0.75 * Math.min(scale, 1.6);
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const flt = this.ctx.createBiquadFilter();
    flt.type = 'bandpass';
    flt.frequency.setValueAtTime(380, now);
    flt.frequency.exponentialRampToValueAtTime(1600, now + dur * 0.45);
    flt.frequency.exponentialRampToValueAtTime(520, now + dur);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.02, now);
    g.gain.linearRampToValueAtTime(0.24, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    noise.connect(flt).connect(g).connect(this.ctx.destination);
    noise.start(now);
    noise.stop(now + dur + 0.02);
  }

  public playRadarPing(): void {
    if (this.muted || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1320, now);
    osc.frequency.exponentialRampToValueAtTime(1040, now + 0.25);
    g.gain.setValueAtTime(0.08, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.3);
  }
}
