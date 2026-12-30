import type { InstrumentMode } from '../types';

export class StringSynth {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private dryGain: GainNode | null = null;
  private wetGain: GainNode | null = null;
  private rockInput: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private muted = false;
  private mode: InstrumentMode = 'rock';

  public async init(): Promise<void> {
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new AudioCtx();

      const compressor = this.ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 4;
      compressor.attack.value = 0.004;
      compressor.release.value = 0.16;

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : 0.85;

      // Clean harp chain
      this.dryGain = this.ctx.createGain();
      this.dryGain.gain.value = 0.72;

      this.wetGain = this.ctx.createGain();
      this.wetGain.gain.value = 0.28;

      const reverb = this.ctx.createConvolver();
      reverb.buffer = this.createHallImpulse(this.ctx, 1.55);

      this.dryGain.connect(compressor);
      this.wetGain.connect(reverb);
      reverb.connect(compressor);

      // Rock guitar tube amp + cabinet chain
      this.rockInput = this.ctx.createGain();
      this.rockInput.gain.value = 1.05;

      const shaper = this.ctx.createWaveShaper();
      shaper.curve = this.createOverdriveCurve(5.2);
      shaper.oversample = '2x';

      const hpFilter = this.ctx.createBiquadFilter();
      hpFilter.type = 'highpass';
      hpFilter.frequency.value = 85;
      hpFilter.Q.value = 0.7;

      const midBoost = this.ctx.createBiquadFilter();
      midBoost.type = 'peaking';
      midBoost.frequency.value = 1400;
      midBoost.Q.value = 1.1;
      midBoost.gain.value = 4.5;

      const cabLowpass = this.ctx.createBiquadFilter();
      cabLowpass.type = 'lowpass';
      cabLowpass.frequency.value = 4200;
      cabLowpass.Q.value = 0.8;

      const rockDry = this.ctx.createGain();
      rockDry.gain.value = 0.78;

      const rockWet = this.ctx.createGain();
      rockWet.gain.value = 0.22;

      this.rockInput.connect(shaper);
      shaper.connect(hpFilter);
      hpFilter.connect(midBoost);
      midBoost.connect(cabLowpass);
      cabLowpass.connect(rockDry);
      cabLowpass.connect(rockWet);
      rockDry.connect(compressor);
      rockWet.connect(reverb);

      compressor.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.noiseBuffer = this.createNoiseBuffer(this.ctx, 0.3);
    }

    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
  }

  public setMode(mode: InstrumentMode): void {
    this.mode = mode;
  }

  public getMode(): InstrumentMode {
    return this.mode;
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
    if (!this.ctx || !this.dryGain || !this.wetGain || !this.rockInput || this.muted) {
      return;
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const clampedVel = Math.min(Math.max(velocity, 0.14), 1.0);
    const clampedPos = Math.min(Math.max(pluckPos, 0.05), 0.95);
    const clampedPan = Math.min(Math.max(pan, -0.85), 0.85);

    const isRock = this.mode === 'rock';
    const buffer = isRock
      ? this.synthesizeRockPowerChord(freq, clampedPos, 2.15)
      : this.synthesizeKarplusStrong(freq, clampedPos, 2.6, 0.28);

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;

    const noteGain = this.ctx.createGain();
    noteGain.gain.value = isRock ? 0.28 + clampedVel * 0.56 : 0.22 + clampedVel * 0.62;

    const panner = this.ctx.createStereoPanner();
    panner.pan.value = clampedPan;

    source.connect(noteGain);
    noteGain.connect(panner);

    if (isRock) {
      panner.connect(this.rockInput);
    } else {
      panner.connect(this.dryGain);
      panner.connect(this.wetGain);
    }

    source.start();
  }

  public playBeat(eighthStep: number): void {
    if (!this.ctx || !this.dryGain || !this.noiseBuffer || this.muted) {
      return;
    }
    if (this.ctx.state === 'suspended') {
      return;
    }

    const now = this.ctx.currentTime;
    const step = eighthStep % 8;

    // Kick on beats 1 and 3 (steps 0, 4)
    if (step === 0 || step === 4) {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(132, now);
      osc.frequency.exponentialRampToValueAtTime(42, now + 0.12);
      gain.gain.setValueAtTime(0.22, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
      osc.connect(gain);
      gain.connect(this.dryGain);
      osc.start(now);
      osc.stop(now + 0.16);
    }

    // Snare on beats 2 and 4 (steps 2, 6)
    if (step === 2 || step === 6) {
      const noise = this.ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = this.ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1850;
      bp.Q.value = 0.85;
      const nGain = this.ctx.createGain();
      nGain.gain.setValueAtTime(0.13, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.13);
      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.dryGain);
      noise.start(now);
      noise.stop(now + 0.14);

      const body = this.ctx.createOscillator();
      const bGain = this.ctx.createGain();
      body.type = 'triangle';
      body.frequency.setValueAtTime(180, now);
      body.frequency.exponentialRampToValueAtTime(95, now + 0.08);
      bGain.gain.setValueAtTime(0.1, now);
      bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
      body.connect(bGain);
      bGain.connect(this.dryGain);
      body.start(now);
      body.stop(now + 0.1);
    }

    // Quiet closed hi-hat on every eighth note
    const hat = this.ctx.createBufferSource();
    hat.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7200;
    const hGain = this.ctx.createGain();
    hGain.gain.setValueAtTime(step % 2 === 0 ? 0.04 : 0.024, now);
    hGain.gain.exponentialRampToValueAtTime(0.001, now + 0.036);
    hat.connect(hp);
    hp.connect(hGain);
    hGain.connect(this.dryGain);
    hat.start(now);
    hat.stop(now + 0.04);
  }

  private synthesizeRockPowerChord(freq: number, pluckPos: number, durationSec: number): AudioBuffer {
    const ctx = this.ctx!;
    const sampleRate = ctx.sampleRate;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, totalSamples, sampleRate);
    const out = buffer.getChannelData(0);

    // Bias pluck position closer to bridge for a punchy pick attack
    const rockPluckPos = Math.min(Math.max(pluckPos * 0.6 + 0.12, 0.08), 0.72);
    const root = this.generateKarplusSamples(freq, rockPluckPos, totalSamples, sampleRate, 0.1, 0.9978);
    const fifth = this.generateKarplusSamples(
      freq * 1.498,
      rockPluckPos,
      totalSamples,
      sampleRate,
      0.08,
      0.9968,
    );

    let peak = 0;
    for (let i = 0; i < totalSamples; i++) {
      const sample = root[i] + fifth[i] * 0.42;
      out[i] = sample;
      const abs = Math.abs(sample);
      if (abs > peak) peak = abs;
    }

    const normScale = peak > 0.0001 ? 0.95 / peak : 1;
    const attackSamples = Math.floor(sampleRate * 0.0012);
    const releaseSamples = Math.floor(sampleRate * 0.07);
    for (let i = 0; i < totalSamples; i++) {
      let env = 1;
      if (i < attackSamples) {
        env = i / Math.max(attackSamples, 1);
      } else if (i > totalSamples - releaseSamples) {
        env = (totalSamples - i) / Math.max(releaseSamples, 1);
      }
      out[i] *= normScale * env;
    }

    return buffer;
  }

  private synthesizeKarplusStrong(
    freq: number,
    pluckPos: number,
    durationSec: number,
    sineMix: number,
  ): AudioBuffer {
    const ctx = this.ctx!;
    const sampleRate = ctx.sampleRate;
    const totalSamples = Math.floor(sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, totalSamples, sampleRate);
    const data = buffer.getChannelData(0);

    const normFreq = Math.min(Math.max((freq - 130) / 550, 0), 1);
    const decay = 0.9974 - normFreq * 0.0028;
    const samples = this.generateKarplusSamples(freq, pluckPos, totalSamples, sampleRate, sineMix, decay);

    let peak = 0;
    for (let i = 0; i < totalSamples; i++) {
      const abs = Math.abs(samples[i]);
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
      data[i] = samples[i] * normScale * env;
    }

    return buffer;
  }

  private generateKarplusSamples(
    freq: number,
    pluckPos: number,
    totalSamples: number,
    sampleRate: number,
    sineMix: number,
    decay: number,
  ): Float32Array {
    const data = new Float32Array(totalSamples);
    const period = Math.max(2, Math.round(sampleRate / Math.max(freq, 40)));
    const seed = new Float32Array(period);

    let lpState = 0;
    const filterAlpha = 0.38 + Math.abs(pluckPos - 0.5) * 0.45 + (1 - sineMix) * 0.14;
    for (let i = 0; i < period; i++) {
      const white = Math.random() * 2 - 1;
      lpState = lpState + Math.min(filterAlpha, 0.95) * (white - lpState);
      const sine = Math.sin((2 * Math.PI * i) / period);
      seed[i] = lpState * (1 - sineMix) + sine * sineMix;
    }

    const delaySamples = Math.max(1, Math.min(period - 1, Math.round(pluckPos * period)));
    for (let i = 0; i < period; i++) {
      const delayed = seed[(i + period - delaySamples) % period];
      data[i] = seed[i] - 0.48 * delayed;
    }

    let mean = 0;
    for (let i = 0; i < period; i++) {
      mean += data[i];
    }
    mean /= period;
    for (let i = 0; i < period; i++) {
      data[i] -= mean;
    }

    for (let i = period; i < totalSamples; i++) {
      const prev1 = data[i - period];
      const prev2 = i - period - 1 >= 0 ? data[i - period - 1] : prev1;
      data[i] = decay * 0.5 * (prev1 + prev2);
    }

    return data;
  }

  private createOverdriveCurve(drive: number): Float32Array<ArrayBuffer> {
    const samples = 2048;
    const curve = new Float32Array(new ArrayBuffer(samples * 4));
    const norm = Math.tanh(drive);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = Math.tanh(x * drive) / norm;
    }
    return curve;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec: number): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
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
        const alpha = 0.25 + (1 - progress) * 0.45;
        lp = lp + alpha * (white - lp);
        channelData[i] = lp * envelope;
      }
    }

    return impulse;
  }
}
