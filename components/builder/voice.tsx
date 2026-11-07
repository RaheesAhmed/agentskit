"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, Square, Loader2, Volume2, VolumeX } from "lucide-react";
import { secretStore } from "@/lib/store/settings";
import type { VoiceConfig } from "@/lib/workflow/voice";
import { Button } from "../ui/button";
import { cn } from "@/lib/utils";

type RecState = "idle" | "recording" | "transcribing";

const pickMime = () => {
  if (typeof MediaRecorder === "undefined") return "";
  return ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported(t)) ?? "";
};

/** Records from the microphone and turns speech into text with the user's OpenAI key. */
export function useVoiceInput(config: VoiceConfig | null, onText: (text: string) => void, onError: (message: string) => void) {
  const [state, setState] = useState<RecState>("idle");
  const [level, setLevel] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const cleanup = useRef<() => void>(() => {});

  useEffect(() => () => cleanup.current(), []);

  const start = useCallback(async () => {
    if (!config) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return onError("This browser can't record audio.");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      return onError("Microphone access was blocked. Allow it in your browser's site settings.");
    }
    const mime = pickMime();
    const recorder = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    const chunks: Blob[] = [];
    // Input level meter, so people can see they're being heard.
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.frequencyBinCount);
    let raf = 0;
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let peak = 0;
      for (const v of data) peak = Math.max(peak, Math.abs(v - 128));
      setLevel(Math.min(1, peak / 64));
      raf = requestAnimationFrame(tick);
    };
    tick();
    cleanup.current = () => {
      cancelAnimationFrame(raf);
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close().catch(() => {});
      setLevel(0);
    };
    recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    recorder.onstop = async () => {
      cleanup.current();
      const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
      if (blob.size < 1200) {
        setState("idle");
        return onError("Didn't catch that — hold the mic a little longer.");
      }
      setState("transcribing");
      try {
        const ext = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
        const form = new FormData();
        form.set("file", blob, `speech.${ext}`);
        form.set("model", config.sttModel);
        if (config.language) form.set("language", config.language);
        const res = await fetch("/api/voice/transcribe", { method: "POST", headers: { "x-openai-key": secretStore.get("OPENAI_API_KEY") ?? "" }, body: form });
        const json = (await res.json()) as { text?: string; error?: string };
        if (!res.ok) throw new Error(json.error || `Transcription failed (${res.status})`);
        if (!json.text?.trim()) throw new Error("No speech detected.");
        onText(json.text.trim());
      } catch (err) {
        onError((err as Error).message);
      } finally {
        setState("idle");
      }
    };
    rec.current = recorder;
    recorder.start();
    setState("recording");
  }, [config, onText, onError]);

  const stop = useCallback(() => {
    if (rec.current?.state === "recording") rec.current.stop();
  }, []);

  return { state, level, start, stop };
}

/** Speaks text with the configured voice; one clip at a time. */
export function useSpeech(config: VoiceConfig | null) {
  const [status, setStatus] = useState<"idle" | "loading" | "playing">("idle");
  const audio = useRef<HTMLAudioElement | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  const stop = useCallback(() => {
    ctrl.current?.abort();
    audio.current?.pause();
    if (audio.current?.src) URL.revokeObjectURL(audio.current.src);
    audio.current = null;
    setStatus("idle");
  }, []);

  useEffect(() => stop, [stop]);

  const speak = useCallback(
    async (text: string): Promise<string | null> => {
      if (!config || !text.trim()) return null;
      stop();
      const c = new AbortController();
      ctrl.current = c;
      setStatus("loading");
      try {
        const res = await fetch("/api/voice/speak", {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-openai-key": secretStore.get("OPENAI_API_KEY") ?? "" },
          body: JSON.stringify({ text, model: config.ttsModel, voice: config.voice, instructions: config.instructions }),
          signal: c.signal,
        });
        if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || `Speech failed (${res.status})`);
        const url = URL.createObjectURL(await res.blob());
        const el = new Audio(url);
        audio.current = el;
        el.onended = () => stop();
        await el.play();
        setStatus("playing");
        return null;
      } catch (err) {
        if ((err as Error).name === "AbortError") return null;
        setStatus("idle");
        return (err as Error).message;
      }
    },
    [config, stop],
  );

  return { status, speak, stop };
}

export function MicButton({ state, level, onStart, onStop, disabled }: { state: RecState; level: number; onStart: () => void; onStop: () => void; disabled?: boolean }) {
  if (state === "transcribing")
    return (
      <Button variant="outline" disabled>
        <Loader2 className="animate-spin" /> Transcribing…
      </Button>
    );
  if (state === "recording")
    return (
      <Button variant="outline" onClick={onStop} className="border-err/40 text-err" aria-label="Stop recording and send">
        <span className="relative grid size-4 place-items-center">
          <span className="absolute inset-0 rounded-full bg-err/30" style={{ transform: `scale(${1 + level * 1.4})`, transition: "transform 80ms linear" }} />
          <Square className="relative size-3 fill-current" />
        </span>
        Stop &amp; send
      </Button>
    );
  return (
    <Button variant="outline" onClick={onStart} disabled={disabled} aria-label="Speak your message" title="Speak your message">
      <Mic /> Speak
    </Button>
  );
}

export function SpeakerButton({ status, onPlay, onStop }: { status: "idle" | "loading" | "playing"; onPlay: () => void; onStop: () => void }) {
  const busy = status !== "idle";
  return (
    <button
      onClick={busy ? onStop : onPlay}
      className={cn("inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium transition-colors hover:bg-hover", busy ? "text-accent" : "text-muted")}
      aria-label={busy ? "Stop speaking" : "Play answer aloud"}
    >
      {status === "loading" ? <Loader2 className="size-3.5 animate-spin" /> : busy ? <VolumeX className="size-3.5" /> : <Volume2 className="size-3.5" />}
      {status === "playing" ? "Stop" : status === "loading" ? "Preparing…" : "Listen"}
    </button>
  );
}
