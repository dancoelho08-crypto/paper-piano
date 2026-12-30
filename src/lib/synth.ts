import { createAudioContext } from "@/lib/tapDetector";

export const NOTES = [
  { name: "C", frequency: 261.63 },
  { name: "D", frequency: 293.66 },
  { name: "E", frequency: 329.63 },
  { name: "F", frequency: 349.23 },
  { name: "G", frequency: 392.0 },
] as const;

export type NoteName = (typeof NOTES)[number]["name"];

const ATTACK_SECONDS = 0.07;
const RELEASE_SECONDS = 0.9;
const PEAK_GAIN = 0.3;

export interface Synth {
  isReady: () => boolean;
  unlock: () => void;
  play: (note: NoteName) => void;
  close: () => void;
}

export function createSynth(): Synth {
  const context = createAudioContext();

  // A sine wave with a little of its second harmonic keeps the tone soft.
  const wave = context.createPeriodicWave(new Float32Array([0, 0, 0]), new Float32Array([0, 1, 0.15]));

  const output = context.createBiquadFilter();
  output.type = "lowpass";
  output.frequency.value = 900;
  output.Q.value = 0.5;
  output.connect(context.destination);

  return {
    isReady: () => context.state === "running",
    unlock() {
      if (context.state !== "running" && context.state !== "closed") context.resume().catch(() => {});
    },
    play(note) {
      const found = NOTES.find((n) => n.name === note);
      if (!found || context.state === "closed") return;
      if (context.state !== "running") context.resume().catch(() => {});

      const start = context.currentTime + 0.01;
      const peak = start + ATTACK_SECONDS;
      const end = peak + RELEASE_SECONDS;

      const oscillator = context.createOscillator();
      oscillator.setPeriodicWave(wave);
      oscillator.frequency.value = found.frequency;

      const envelope = context.createGain();
      envelope.gain.setValueAtTime(0, context.currentTime);
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(PEAK_GAIN, peak);
      envelope.gain.exponentialRampToValueAtTime(0.001, end - 0.05);
      envelope.gain.linearRampToValueAtTime(0, end);

      oscillator.connect(envelope);
      envelope.connect(output);
      oscillator.onended = () => {
        oscillator.disconnect();
        envelope.disconnect();
      };
      oscillator.start(start);
      oscillator.stop(end + 0.01);
    },
    close() {
      output.disconnect();
      if (context.state !== "closed") context.close().catch(() => {});
    },
  };
}
