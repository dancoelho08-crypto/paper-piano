"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  describeMicrophoneError,
  INSECURE_MESSAGE,
  isSecurePage,
  MicrophoneError,
  openMicrophone,
  RAW_SETTINGS,
  stopStream,
  type AppliedSettings,
  type RawSetting,
} from "@/lib/microphone";
import { createSynth, NOTES, type NoteName, type Synth } from "@/lib/synth";
import {
  createAudioContext,
  DEFAULT_SENSITIVITY,
  startTapDetector,
  type TapDetector,
} from "@/lib/tapDetector";

type Status = "idle" | "starting" | "listening";

interface Session {
  context: AudioContext | null;
  stream: MediaStream | null;
  detector: TapDetector | null;
  closed: boolean;
}

const SETTING_LABELS: Record<RawSetting, string> = {
  echoCancellation: "Echo cancellation",
  noiseSuppression: "Noise suppression",
  autoGainControl: "Auto gain control",
};

function closeSession(session: Session) {
  session.closed = true;
  session.detector?.stop();
  session.detector = null;
  if (session.stream) stopStream(session.stream);
  session.stream = null;
  if (session.context && session.context.state !== "closed") {
    session.context.close().catch(() => {});
  }
  session.context = null;
}

export default function Page() {
  const [status, setStatus] = useState<Status>("idle");
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppliedSettings | null>(null);
  const [taps, setTaps] = useState(0);
  const [level, setLevel] = useState(0);
  const [sensitivity, setSensitivity] = useState(DEFAULT_SENSITIVITY);
  const [flash, setFlash] = useState(false);

  const sessionRef = useRef<Session | null>(null);
  const sensitivityRef = useRef(DEFAULT_SENSITIVITY);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const synthRef = useRef<Synth | null>(null);
  const playedOnPress = useRef(false);

  const stop = useCallback(() => {
    if (sessionRef.current) closeSession(sessionRef.current);
    sessionRef.current = null;
  }, []);

  function stopListening() {
    stop();
    setStatus("idle");
    setLevel(0);
    setSettings(null);
    if (flashTimer.current) clearTimeout(flashTimer.current);
    flashTimer.current = null;
    setFlash(false);
  }

  useEffect(() => {
    if (!isSecurePage()) setError(INSECURE_MESSAGE);
    return () => {
      stop();
      synthRef.current?.close();
      synthRef.current = null;
      if (flashTimer.current) clearTimeout(flashTimer.current);
    };
  }, [stop]);

  async function start() {
    if (sessionRef.current) return;
    setError(null);
    setSettings(null);
    setLevel(0);

    if (!isSecurePage()) {
      setError(INSECURE_MESSAGE);
      return;
    }

    const session: Session = { context: null, stream: null, detector: null, closed: false };
    sessionRef.current = session;
    setStatus("starting");

    try {
      // Create and resume audio during the button press so phones allow it.
      const context = createAudioContext();
      session.context = context;
      context.resume().catch(() => {});
      synthRef.current ??= createSynth();
      synthRef.current.unlock();

      const mic = await openMicrophone();
      if (session.closed) {
        stopStream(mic.stream);
        return;
      }
      session.stream = mic.stream;
      setSettings(mic.settings);

      mic.track.addEventListener("ended", () => {
        if (session.closed) return;
        stopListening();
        setError("The microphone was disconnected. Press Start to listen again.");
      });

      const detector = await startTapDetector(context, mic.stream, sensitivityRef.current, {
        onTap: () => {
          if (session.closed) return;
          setTaps((count) => count + 1);
          setFlash(true);
          if (flashTimer.current) clearTimeout(flashTimer.current);
          flashTimer.current = setTimeout(() => setFlash(false), 150);
        },
        onLevel: (value) => {
          if (session.closed) return;
          setLevel((previous) => (value > previous ? value : previous * 0.7 + value * 0.3));
        },
      });
      if (session.closed) {
        detector.stop();
        return;
      }
      session.detector = detector;
      detector.setSensitivity(sensitivityRef.current);

      if (context.state !== "running") {
        await Promise.race([context.resume(), new Promise((resolve) => setTimeout(resolve, 2000))]);
        if (session.closed) return;
        if ((context.state as AudioContextState) !== "running") {
          throw new Error("The browser did not start audio. Press Start again.");
        }
      }
      setStatus("listening");
    } catch (err) {
      if (session.closed) return;
      stop();
      setStatus("idle");
      setSettings(null);
      setLevel(0);
      if (err instanceof MicrophoneError) {
        setError(describeMicrophoneError(err));
      } else {
        setError(err instanceof Error && err.message ? err.message : "Could not start listening. Please try again.");
      }
    }
  }

  function changeSensitivity(value: number) {
    sensitivityRef.current = value;
    setSensitivity(value);
    sessionRef.current?.detector?.setSensitivity(value);
  }

  function playNote(note: NoteName) {
    try {
      synthRef.current ??= createSynth();
      sessionRef.current?.detector?.noteStarted();
      synthRef.current.play(note);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : "Could not play the note.");
    }
  }

  const levelPercent = Math.round(level * 100);
  const sensitivityPercent = Math.round(sensitivity * 100);

  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-md flex-col gap-4 px-4 py-5">
      <header>
        <h1 className="text-2xl font-bold">Paper Piano</h1>
        <p className="text-base text-slate-600">Tap the desk and watch the count go up, or play the notes.</p>
      </header>

      {error && (
        <p role="alert" className="rounded-xl border-2 border-red-300 bg-red-50 p-3 text-base font-medium text-red-800">
          {error}
        </p>
      )}

      <section
        aria-label="Tap counter"
        className={`rounded-3xl border-4 p-3 text-center transition-colors duration-100 ${
          flash ? "border-amber-500 bg-amber-200" : "border-slate-200 bg-white"
        }`}
      >
        <p className="text-lg font-semibold text-slate-600">Taps</p>
        <p data-testid="tap-count" aria-live="polite" className="text-7xl font-extrabold tabular-nums leading-tight">
          {taps}
        </p>
      </section>

      <section aria-label="Notes" className="grid grid-cols-5 gap-2">
        {NOTES.map(({ name }) => (
          <button
            key={name}
            type="button"
            aria-label={`Play ${name}`}
            data-testid={`note-${name}`}
            onPointerDown={(event) => {
              // Phones only unlock audio on release, so the first touch waits for the click.
              const canPlayNow =
                event.button === 0 && (event.pointerType === "mouse" || synthRef.current?.isReady() === true);
              playedOnPress.current = canPlayNow;
              if (canPlayNow) playNote(name);
            }}
            onClick={(event) => {
              if (event.detail === 0 || !playedOnPress.current) playNote(name);
              playedOnPress.current = false;
            }}
            onContextMenu={(event) => event.preventDefault()}
            className="flex h-28 touch-manipulation select-none items-end justify-center rounded-b-2xl rounded-t-lg border-2 border-slate-900 bg-white pb-3 text-2xl font-bold shadow-sm active:bg-amber-200"
          >
            {name}
          </button>
        ))}
      </section>

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <div className="mb-2 flex justify-between text-base font-semibold">
          <span>Sound level</span>
          <span className="tabular-nums text-slate-600">{levelPercent}%</span>
        </div>
        <div
          role="meter"
          aria-label="Sound level"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={levelPercent}
          className="h-6 overflow-hidden rounded-full bg-slate-200"
        >
          <div className="h-full rounded-full bg-emerald-500" style={{ width: `${levelPercent}%` }} />
        </div>
      </section>

      <section className="rounded-2xl bg-white p-4 shadow-sm">
        <label htmlFor="sensitivity" className="flex justify-between text-base font-semibold">
          <span>Sensitivity</span>
          <span className="tabular-nums text-slate-600">{sensitivityPercent}%</span>
        </label>
        <input
          id="sensitivity"
          type="range"
          min={0}
          max={100}
          step={1}
          value={sensitivityPercent}
          onChange={(event) => changeSensitivity(Number(event.target.value) / 100)}
          className="mt-2 h-10 w-full accent-amber-500"
        />
        <div className="flex justify-between text-sm text-slate-500">
          <span>Fewer taps</span>
          <span>More taps</span>
        </div>
      </section>

      <div className="flex flex-col gap-2">
        <div className="flex gap-3">
          <button
            type="button"
            onClick={status === "idle" ? start : stopListening}
            className={`min-h-14 flex-1 rounded-2xl px-4 text-xl font-bold text-white ${
              status === "idle" ? "bg-slate-900" : "bg-red-600"
            }`}
          >
            {status === "idle" ? "Start" : "Stop"}
          </button>
          <button
            type="button"
            onClick={() => setTaps(0)}
            className="min-h-14 flex-1 rounded-2xl border-2 border-slate-900 bg-white px-4 text-xl font-bold"
          >
            Reset
          </button>
        </div>
        <p role="status" data-testid="mic-status" className="text-center text-base font-semibold text-slate-600">
          {status === "idle" ? "Microphone off" : status === "starting" ? "Starting…" : "Listening"}
        </p>
      </div>

      <section aria-label="Microphone settings" className="rounded-2xl bg-white p-4 shadow-sm">
        <h2 className="mb-2 text-base font-semibold">Microphone settings applied</h2>
        {settings ? (
          <dl className="space-y-1 text-base">
            {RAW_SETTINGS.map((key) => (
              <div key={key} className="flex justify-between gap-3">
                <dt>{SETTING_LABELS[key]}</dt>
                <dd data-testid={key} className="font-semibold">
                  {settings[key]}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-base text-slate-500">
            {status === "idle" ? "Microphone is off. Press Start to see them." : "Opening the microphone…"}
          </p>
        )}
      </section>
    </main>
  );
}
