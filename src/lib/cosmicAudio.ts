// src/lib/cosmicAudio.ts
// Pure Web Audio API procedural sonification engine for SkyTrace:
// 1. Live orbital solar-wind & aurora Kp ambient synth (3D Earth globe)
// 2. Exoplanet transit & photometric light-curve sonification scanner (Research Lab)

export interface SonifyPoint {
  day: number;
  flux: number;
  z: number;
  isAnomaly: boolean;
}

const COSMIC_PENTATONIC_HZ = [
  130.81, // C3
  146.83, // D3
  164.81, // E3
  196.0,  // G3
  220.0,  // A3
  261.63, // C4
  293.66, // D4
  329.63, // E4
  392.0,  // G4
  440.0,  // A4
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
];

function createAudioCtx(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  return new Ctor();
}

export class CosmicAmbientEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private windFilter: BiquadFilterNode | null = null;
  private windGain: GainNode | null = null;
  private auroraGain: GainNode | null = null;
  private nodesToStop: Array<{ stop: () => void; disconnect: () => void }> = [];
  private active = false;
  private kpIndex = 2.0;

  isActive(): boolean {
    return this.active;
  }

  async start(initialKp = 2.0): Promise<boolean> {
    if (this.active) return true;
    this.kpIndex = Math.max(0, Math.min(9, initialKp));

    const ctx = this.ctx ?? createAudioCtx();
    if (!ctx) return false;
    this.ctx = ctx;

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.0001, now);
    master.gain.exponentialRampToValueAtTime(0.22, now + 1.1);
    master.connect(ctx.destination);
    this.masterGain = master;

    // Warm low-pass filter shaped by live NOAA Kp geomagnetic storm index
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(this.kpToCutoff(this.kpIndex), now);
    filter.Q.setValueAtTime(1.4, now);
    filter.connect(master);
    this.filterNode = filter;

    // Deep space harmonic pad (A1 + E2 + A2 + shimmering fifth)
    const freqs: Array<{ hz: number; type: OscillatorType; gain: number }> = [
      { hz: 55.0, type: 'sine', gain: 0.34 },
      { hz: 82.41, type: 'sine', gain: 0.22 },
      { hz: 110.25, type: 'triangle', gain: 0.14 },
      { hz: 164.81, type: 'sine', gain: 0.1 },
    ];
    for (const spec of freqs) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = spec.type;
      osc.frequency.setValueAtTime(spec.hz, now);
      g.gain.setValueAtTime(spec.gain, now);
      osc.connect(g);
      g.connect(filter);
      osc.start(now);
      this.nodesToStop.push(osc);
    }

    // Aurora geomagnetic shimmer oscillator (louder during higher Kp storm activity)
    const auroraOsc = ctx.createOscillator();
    auroraOsc.type = 'sine';
    auroraOsc.frequency.setValueAtTime(329.63, now);
    const auroraG = ctx.createGain();
    auroraG.gain.setValueAtTime(this.kpToAuroraGain(this.kpIndex), now);
    auroraOsc.connect(auroraG);
    auroraG.connect(filter);
    auroraOsc.start(now);
    this.auroraGain = auroraG;
    this.nodesToStop.push(auroraOsc);

    // Filtered procedural solar-wind noise stream
    const bufferLen = ctx.sampleRate * 3;
    const noiseBuffer = ctx.createBuffer(1, bufferLen, ctx.sampleRate);
    const ch = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferLen; i++) {
      ch[i] = (Math.random() * 2 - 1) * 0.45;
    }
    const noiseSrc = ctx.createBufferSource();
    noiseSrc.buffer = noiseBuffer;
    noiseSrc.loop = true;

    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.setValueAtTime(340 + this.kpIndex * 55, now);
    windFilter.Q.setValueAtTime(2.6, now);

    // Slow LFO breathing across solar wind frequency
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.setValueAtTime(0.09, now);
    const lfoGain = ctx.createGain();
    lfoGain.gain.setValueAtTime(110, now);
    lfo.connect(lfoGain);
    lfoGain.connect(windFilter.frequency);
    lfo.start(now);

    const windG = ctx.createGain();
    windG.gain.setValueAtTime(0.065 + (this.kpIndex / 9) * 0.08, now);

    noiseSrc.connect(windFilter);
    windFilter.connect(windG);
    windG.connect(master);
    noiseSrc.start(now);

    this.windFilter = windFilter;
    this.windGain = windG;
    this.nodesToStop.push(noiseSrc, lfo);

    this.active = true;
    return true;
  }

  private kpToCutoff(kp: number): number {
    return 240 + Math.max(0, Math.min(9, kp)) * 95;
  }

  private kpToAuroraGain(kp: number): number {
    return 0.015 + (Math.max(0, Math.min(9, kp)) / 9) * 0.085;
  }

  setKpIndex(kp: number): void {
    this.kpIndex = Math.max(0, Math.min(9, kp));
    if (!this.active || !this.ctx) return;
    const now = this.ctx.currentTime;
    this.filterNode?.frequency.setTargetAtTime(this.kpToCutoff(this.kpIndex), now, 0.35);
    this.auroraGain?.gain.setTargetAtTime(this.kpToAuroraGain(this.kpIndex), now, 0.35);
    this.windFilter?.frequency.setTargetAtTime(340 + this.kpIndex * 55, now, 0.35);
    this.windGain?.gain.setTargetAtTime(0.065 + (this.kpIndex / 9) * 0.08, now, 0.35);
  }

  playTelemetryChime(kind: 'iss' | 'pin'): void {
    if (!this.active || !this.ctx || !this.masterGain) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = kind === 'iss' ? 'triangle' : 'sine';
    const baseHz = kind === 'iss' ? 587.33 : 440.0;
    osc.frequency.setValueAtTime(baseHz, now);
    osc.frequency.exponentialRampToValueAtTime(kind === 'iss' ? 880 : 659.25, now + 0.18);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.14, now + 0.025);
    g.gain.exponentialRampToValueAtTime(0.0008, now + 0.34);
    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.36);
  }

  stop(): void {
    this.active = false;
    const ctx = this.ctx;
    const master = this.masterGain;
    const nodes = this.nodesToStop.splice(0);
    this.masterGain = null;
    this.filterNode = null;
    this.windFilter = null;
    this.windGain = null;
    this.auroraGain = null;

    if (ctx && master) {
      const now = ctx.currentTime;
      try {
        master.gain.cancelScheduledValues(now);
        master.gain.setValueAtTime(Math.max(0.0001, master.gain.value), now);
        master.gain.exponentialRampToValueAtTime(0.0001, now + 0.25);
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        for (const n of nodes) {
          try {
            n.stop();
          } catch {
            // ignore
          }
          try {
            n.disconnect();
          } catch {
            // ignore
          }
        }
        try {
          master.disconnect();
        } catch {
          // ignore
        }
      }, 280);
    } else {
      for (const n of nodes) {
        try {
          n.stop();
          n.disconnect();
        } catch {
          // ignore
        }
      }
    }
  }

  dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}

export class LightCurveSonifier {
  private ctx: AudioContext | null = null;
  private timerId: number | null = null;
  private carrier: OscillatorNode | null = null;
  private harmonic: OscillatorNode | null = null;
  private envGain: GainNode | null = null;
  private playing = false;

  isPlaying(): boolean {
    return this.playing;
  }

  async play(
    points: SonifyPoint[],
    callbacks: {
      onStep: (idx: number | null) => void;
      onComplete: () => void;
    },
    stepMs = 78,
  ): Promise<boolean> {
    this.stop();
    if (!points.length) return false;

    const ctx = this.ctx ?? createAudioCtx();
    if (!ctx) return false;
    this.ctx = ctx;

    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        return false;
      }
    }

    const fluxes = points.map((p) => p.flux);
    const minF = Math.min(...fluxes);
    const maxF = Math.max(...fluxes);
    const span = Math.max(0.002, maxF - minF);

    const now = ctx.currentTime;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.Q.setValueAtTime(1.8, now);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(0.14, now + 0.08);
    filter.connect(env);
    env.connect(ctx.destination);

    const carrier = ctx.createOscillator();
    carrier.type = 'sine';
    const harmonic = ctx.createOscillator();
    harmonic.type = 'triangle';
    const harmGain = ctx.createGain();
    harmGain.gain.setValueAtTime(0.28, now);

    carrier.connect(filter);
    harmonic.connect(harmGain);
    harmGain.connect(filter);

    carrier.start(now);
    harmonic.start(now);

    this.carrier = carrier;
    this.harmonic = harmonic;
    this.envGain = env;
    this.playing = true;

    let idx = 0;
    const step = () => {
      if (!this.playing || !this.ctx || idx >= points.length) {
        this.stop();
        callbacks.onStep(null);
        callbacks.onComplete();
        return;
      }

      const pt = points[idx];
      const norm = Math.max(0, Math.min(1, (pt.flux - minF) / span));
      // Quantize softly toward cosmic pentatonic scale while preserving continuous micro-pitch expressiveness
      const scalePos = norm * (COSMIC_PENTATONIC_HZ.length - 1);
      const lo = Math.floor(scalePos);
      const hi = Math.min(COSMIC_PENTATONIC_HZ.length - 1, lo + 1);
      const frac = scalePos - lo;
      const freq = COSMIC_PENTATONIC_HZ[lo] * (1 - frac) + COSMIC_PENTATONIC_HZ[hi] * frac;

      const t = this.ctx.currentTime;
      carrier.frequency.setTargetAtTime(freq, t, 0.025);
      harmonic.frequency.setTargetAtTime(freq * 1.5, t, 0.025);
      filter.frequency.setTargetAtTime(500 + norm * 1700, t, 0.03);

      // Crystal alert chime whenever a transit dip or outlier crosses |Z| threshold
      if (pt.isAnomaly) {
        const chimeOsc = this.ctx.createOscillator();
        const chimeGain = this.ctx.createGain();
        chimeOsc.type = 'sine';
        chimeOsc.frequency.setValueAtTime(pt.z < 0 ? 880 : 1046.5, t);
        chimeGain.gain.setValueAtTime(0.001, t);
        chimeGain.gain.linearRampToValueAtTime(0.11, t + 0.015);
        chimeGain.gain.exponentialRampToValueAtTime(0.0005, t + 0.16);
        chimeOsc.connect(chimeGain);
        chimeGain.connect(this.ctx.destination);
        chimeOsc.start(t);
        chimeOsc.stop(t + 0.18);
      }

      callbacks.onStep(idx);
      idx++;
      this.timerId = window.setTimeout(step, stepMs);
    };

    step();
    return true;
  }

  stop(): void {
    this.playing = false;
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    const ctx = this.ctx;
    const carrier = this.carrier;
    const harmonic = this.harmonic;
    const env = this.envGain;
    this.carrier = null;
    this.harmonic = null;
    this.envGain = null;

    if (ctx && env) {
      const now = ctx.currentTime;
      try {
        env.gain.cancelScheduledValues(now);
        env.gain.setValueAtTime(Math.max(0.0001, env.gain.value), now);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.08);
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        try {
          carrier?.stop();
          carrier?.disconnect();
          harmonic?.stop();
          harmonic?.disconnect();
          env.disconnect();
        } catch {
          // ignore
        }
      }, 100);
    }
  }

  dispose(): void {
    this.stop();
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
