// AudioWorklet that listens for sharp clicks (desk taps) in the microphone signal.
// It only sends numbers (a level and a tap event) back to the page. Its output stays silent.

const HIGH_PASS_HZ = 800;
const FRAME_SECONDS = 0.002;
const REFRACTORY_SECONDS = 0.2;
const WARMUP_SECONDS = 0.4;
const LEVEL_SECONDS = 0.05;
// While a note starts, the threshold is raised, then eases back to normal.
const NOTE_BOOST = 3;
const NOTE_HOLD_SECONDS = 0.15;
const NOTE_EASE_SECONDS = 0.15;

function highPassCoefficients(cutoff, rate) {
  const w0 = (2 * Math.PI * cutoff) / rate;
  const cos = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return {
    b0: (1 + cos) / 2 / a0,
    b1: -(1 + cos) / a0,
    b2: (1 + cos) / 2 / a0,
    a1: (-2 * cos) / a0,
    a2: (1 - alpha) / a0,
  };
}

function smoothing(seconds) {
  return 1 - Math.exp(-FRAME_SECONDS / seconds);
}

class TapProcessor extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.filter = highPassCoefficients(HIGH_PASS_HZ, sampleRate);
    // Two cascaded filters give a steeper cut of low sounds.
    this.stages = [
      { x1: 0, x2: 0, y1: 0, y2: 0 },
      { x1: 0, x2: 0, y1: 0, y2: 0 },
    ];

    this.frameSize = Math.max(1, Math.round(sampleRate * FRAME_SECONDS));
    this.frameSum = 0;
    this.frameCount = 0;

    this.frames = 0;
    this.background = 0;
    this.recent = 0;
    this.refractory = 0;
    this.armed = true;
    this.noteAge = Infinity;

    this.warmupFrames = Math.round(WARMUP_SECONDS / FRAME_SECONDS);
    this.refractoryFrames = Math.round(REFRACTORY_SECONDS / FRAME_SECONDS);
    this.levelFrames = Math.round(LEVEL_SECONDS / FRAME_SECONDS);

    this.warmupRate = smoothing(0.05);
    this.riseRate = smoothing(0.6);
    this.fallRate = smoothing(0.25);
    this.recentRate = smoothing(0.015);

    this.levelPeak = 0;
    this.levelCount = 0;

    const initial = options && options.processorOptions ? options.processorOptions.sensitivity : undefined;
    this.setSensitivity(typeof initial === "number" ? initial : 0.75);

    this.port.onmessage = (event) => {
      const data = event.data;
      if (data && data.type === "sensitivity") this.setSensitivity(data.value);
      if (data && data.type === "note") this.noteAge = 0;
    };
  }

  setSensitivity(value) {
    const s = Math.min(1, Math.max(0, Number(value) || 0));
    // How many times louder than the background a click must be.
    this.ratio = 10 * Math.pow(2.2 / 10, s);
    // Quietest click that can count, so near-silence is never a tap.
    this.floor = 0.02 * Math.pow(0.0008 / 0.02, s);
  }

  highPass(sample) {
    const f = this.filter;
    let x = sample;
    for (const st of this.stages) {
      const y = f.b0 * x + f.b1 * st.x1 + f.b2 * st.x2 - f.a1 * st.y1 - f.a2 * st.y2;
      st.x2 = st.x1;
      st.x1 = x;
      st.y2 = st.y1;
      st.y1 = y;
      x = y;
    }
    return x;
  }

  noteBoost() {
    const age = this.noteAge;
    if (age < NOTE_HOLD_SECONDS) return NOTE_BOOST;
    const eased = (age - NOTE_HOLD_SECONDS) / NOTE_EASE_SECONDS;
    if (eased >= 1) return 1;
    return NOTE_BOOST + (1 - NOTE_BOOST) * eased;
  }

  analyze(energy) {
    this.frames++;
    const boost = this.noteBoost();
    this.noteAge += FRAME_SECONDS;
    if (energy > this.levelPeak) this.levelPeak = energy;

    if (this.frames <= this.warmupFrames) {
      this.background = this.frames === 1 ? energy : this.background + (energy - this.background) * this.warmupRate;
      this.recent = energy;
    } else {
      const threshold = Math.max(this.floor, this.background * this.ratio);

      if (this.refractory > 0) {
        this.refractory--;
      } else if (this.armed && energy > threshold * boost && energy > this.recent * 2 * boost) {
        this.refractory = this.refractoryFrames;
        this.armed = false;
        this.port.postMessage({ type: "tap" });
      }

      // Wait for the sound to settle before another tap can count.
      if (!this.armed && energy < threshold * 0.7) this.armed = true;

      // Keep the start of a note from raising the background level.
      if (this.refractory === 0 && (boost === 1 || energy < this.background)) {
        const rate = energy > this.background ? this.riseRate : this.fallRate;
        this.background += (energy - this.background) * rate;
      }
      this.recent += (energy - this.recent) * this.recentRate;
    }

    if (++this.levelCount >= this.levelFrames) {
      const db = 20 * Math.log10(this.levelPeak + 1e-9);
      const level = Math.min(1, Math.max(0, (db + 70) / 60));
      this.port.postMessage({ type: "level", value: level });
      this.levelPeak = 0;
      this.levelCount = 0;
    }
  }

  process(inputs, outputs) {
    for (const output of outputs) {
      for (const channel of output) channel.fill(0);
    }

    const input = inputs[0] && inputs[0][0];
    if (!input) return true;

    for (let i = 0; i < input.length; i++) {
      const y = this.highPass(input[i]);
      this.frameSum += y * y;
      if (++this.frameCount === this.frameSize) {
        this.analyze(Math.sqrt(this.frameSum / this.frameSize));
        this.frameSum = 0;
        this.frameCount = 0;
      }
    }
    return true;
  }
}

registerProcessor("tap-processor", TapProcessor);
