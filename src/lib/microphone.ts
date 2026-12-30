export const RAW_SETTINGS = ["echoCancellation", "noiseSuppression", "autoGainControl"] as const;

export type RawSetting = (typeof RAW_SETTINGS)[number];

export type AppliedSettings = Record<RawSetting, string>;

export interface Microphone {
  stream: MediaStream;
  track: MediaStreamTrack;
  settings: AppliedSettings;
}

export class MicrophoneError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MicrophoneError";
  }
}

export const INSECURE_MESSAGE =
  "The microphone only works on a secure page. Open this app with https:// or on localhost.";

export function isSecurePage(): boolean {
  return typeof window !== "undefined" && window.isSecureContext;
}

export function readAppliedSettings(track: MediaStreamTrack): AppliedSettings {
  const settings = track.getSettings() as unknown as Record<string, unknown>;
  const applied = {} as AppliedSettings;
  for (const key of RAW_SETTINGS) {
    const value = settings[key];
    if (value === undefined || value === null) {
      applied[key] = "not reported";
    } else if (value === true) {
      applied[key] = "on";
    } else if (value === false) {
      applied[key] = "off";
    } else {
      applied[key] = String(value);
    }
  }
  return applied;
}

export function describeMicrophoneError(error: unknown): string {
  if (error instanceof MicrophoneError) return error.message;
  const name = error instanceof Error || error instanceof DOMException ? error.name : "";
  switch (name) {
    case "NotAllowedError":
    case "PermissionDeniedError":
    case "SecurityError":
      return "Microphone access is blocked. Allow the microphone in your browser's site settings, then press Start again.";
    case "NotFoundError":
    case "DevicesNotFoundError":
    case "OverconstrainedError":
      return "No microphone was found. Connect or enable a microphone, then press Start again.";
    case "NotReadableError":
    case "TrackStartError":
    case "AbortError":
      return "The microphone could not be opened. Close other apps that may be using it, then press Start again.";
    default:
      return "Something went wrong while starting the microphone. Please try again.";
  }
}

export function stopStream(stream: MediaStream): void {
  for (const track of stream.getTracks()) track.stop();
}

export async function openMicrophone(): Promise<Microphone> {
  if (!isSecurePage()) throw new MicrophoneError(INSECURE_MESSAGE);
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new MicrophoneError("This browser cannot use the microphone. Try Chrome.");
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      video: false,
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
  } catch (error) {
    throw new MicrophoneError(describeMicrophoneError(error));
  }

  const track = stream.getAudioTracks()[0];
  if (!track) {
    stopStream(stream);
    throw new MicrophoneError("No microphone was found. Connect or enable a microphone, then press Start again.");
  }

  return { stream, track, settings: readAppliedSettings(track) };
}
