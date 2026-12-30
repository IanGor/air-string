export class StringSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private muted = false;

  public async init(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.85;

      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.72;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.28;

      const reverb = this.ctx.createConvolver();
      reverb.buffer = this.createHallImpulse(this.ctx, 1.85);

      this.dryGain.connect(compressor);
      this.wetGain.connect(reverb);
      reverb.connect(compressor);
      compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public pluck(freq: number, velocity: number, pluckPos: number, pan = 0): void {
    if (!this.ctx || !this.dryGain || !this.wetGain || this.muted) {
      return;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const clampedVel = Math.min(Math.max(velocity, 0.12), 1.0);
    const clampedPos = Math.min(Math.max(pluckPos, 0.05), 0.95);
    const clampedPan = Math.min(Math.max(pan, -0.85), 0.85);

    const buffer = this.synthesizeKarplusStrong(freq, clampedPos, 2.6);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    const noteGain = this.ctx.createGain();
    noteGain.gain.value = 0.22 + clampedVel * 0.62;

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = clampedPan;

    source.connect(noteGain);
    noteGain.connect(panner);
    panner.connect(this.dryGain);
    panner.connect(this.wetGain);

    source.start();
  }

  private synthesizeKarplusStrong(freq: number, pluckPos: number, durationSec: number): AudioBuffer {
    const ctx = this.ctx!;
    const sampleRate = ctx.sampleRate;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, totalSamples, sampleRate);
    const data = buffer.getChannelData(0);

    const period = Math.max(2, Math.round(sampleRate / Math.max(freq, 40)));
    const seed = new Float32Array(period);

    // Filtered noise + gentle fundamental blend for a warm harp-like attack
    let lpState = 0;
    const filterAlpha = 0.38 + Math.abs(pluckPos - 0.5) * 0.45;
    for (let i = 0; i < period; i++) {
      const white = Math.random() * 2 - 1;
      lpState = lpState + filterAlpha * (white - lpState);
      const sine = Math.sin((2 * Math.PI * i) / period);
      seed[i] = lpState * 0.72 + sine * 0.28;
    }

    // Comb-filter shaping based on pluck position:
    // center pluck (0.5) -> warmer; near bridge/nut -> brighter harmonics
    const delaySamples = Math.max(1, Math.min(period - 1, Math.round(pluckPos * period)));
    for (let i = 0; i < period; i++) {
      const delayed = seed[(i + period - delaySamples) % period];
      data[i] = seed[i] - 0.48 * delayed;
    }

    // Remove DC offset from initial wavetable
    let mean = 0;
    for (let i = 0; i < period; i++) {
      mean += data[i];
    }
    mean /= period;
    for (let i = 0; i < period; i++) {
      data[i] -= mean;
    }

    // Frequency-compensated decay so low and high notes ring naturally
    const normFreq = Math.min(Math.max((freq - 130) / 550, 0), 1);
    const decay = 0.9974 - normFreq * 0.0028;

    for (let i = period; i < totalSamples; i++) {
      const prev1 = data[i - period];
      const prev2 = i - period - 1 >= 0 ? data[i - period - 1] : prev1;
      data[i] = decay * 0.5 * (prev1 + prev2);
    }

    // Normalize peak safely and apply smooth attack/release ramps
    let peak = 0;
    for (let i = 0; i < totalSamples; i++) {
      const abs = Math.abs(data[i]);
      if (abs > peak) peak = abs;
    }
    const normScale = peak > 0.0001 ? 0.9 / peak : 1;

    const attackSamples = Math.floor(sampleRate * 0.002);
    const releaseSamples = Math.floor(sampleRate * 0.06);
    for (let i = 0; i < totalSamples; i++) {
      let env = 1;
      if (i < attackSamples) {
        env = i / Math.max(attackSamples, 1);
      } else if (i > totalSamples - releaseSamples) {
        env = (totalSamples - i) / Math.max(releaseSamples, 1);
      }
      data[i] *= normScale * env;
    }

    return buffer;
  }

  private createHallImpulse(ctx: AudioContext, durationSec: number): AudioBuffer {
    const sampleRate = ctx.sampleRate;
    const length = Math.floor(sampleRate * durationSec);
    const impulse = ctx.createBuffer(2, length, sampleRate);

    for (let ch = 0; ch < 2; ch++) {
      const channelData = impulse.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < length; i++) {
        const progress = i / length;
        const envelope = Math.pow(1 - progress, 2.7);
        const white = Math.random() * 2 - 1;
        // Softly darken tail over time for a warm hall feel
        const alpha = 0.25 + (1 - progress) * 0.45;
        lp = lp + alpha * (white - lp);
        channelData[i] = lp * envelope;
      }
    }

    return impulse;
  }
}
