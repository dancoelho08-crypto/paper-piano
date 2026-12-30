export const DEFAULT_SENSITIVITY = 0.75;

export interface TapDetectorCallbacks {
  onTap: () => void;
  onLevel: (level: number) => void;
}

export interface TapDetector {
  setSensitivity: (value: number) => void;
  noteStarted: () => void;
  stop: () => void;
}

type WorkletMessage = { type: "tap" } | { type: "level"; value: number };

export function createAudioContext(): AudioContext {
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error("This browser does not support Web Audio. Try Chrome.");
  return new Ctor({ latencyHint: "interactive" });
}

export async function startTapDetector(
  context: AudioContext,
  stream: MediaStream,
  sensitivity: number,
  callbacks: TapDetectorCallbacks,
): Promise<TapDetector> {
  if (!context.audioWorklet) {
    throw new Error("This browser cannot listen for taps. Try an up-to-date Chrome.");
  }

  try {
    await context.audioWorklet.addModule("/tap-worklet.js");
  } catch {
    throw new Error("Could not load the tap listener. Reload the page and try again.");
  }

  const source = context.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(context, "tap-processor", {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
    channelCount: 1,
    channelCountMode: "explicit",
    processorOptions: { sensitivity },
  });

  node.port.onmessage = (event: MessageEvent<WorkletMessage>) => {
    const message = event.data;
    if (message.type === "tap") callbacks.onTap();
    else if (message.type === "level") callbacks.onLevel(message.value);
  };

  // The worklet writes silence. A muted gain keeps it running without playing the mic.
  const mute = context.createGain();
  mute.gain.value = 0;

  source.connect(node);
  node.connect(mute);
  mute.connect(context.destination);

  return {
    setSensitivity(value) {
      node.port.postMessage({ type: "sensitivity", value });
    },
    noteStarted() {
      node.port.postMessage({ type: "note" });
    },
    stop() {
      node.port.onmessage = null;
      node.port.close();
      source.disconnect();
      node.disconnect();
      mute.disconnect();
    },
  };
}
