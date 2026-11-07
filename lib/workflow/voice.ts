// Voice conversations: speech-to-text → workflow → text-to-speech (the
// "sandwich" architecture from the LangChain voice agent guide), using
// OpenAI's audio APIs. Configured on the Input step.

import type { Workflow } from "./types";

export const STT_MODELS = [
  { value: "gpt-4o-mini-transcribe", label: "GPT-4o mini Transcribe (fast)" },
  { value: "gpt-4o-transcribe", label: "GPT-4o Transcribe (most accurate)" },
  { value: "whisper-1", label: "Whisper" },
];

export const TTS_MODELS = [
  { value: "gpt-4o-mini-tts", label: "GPT-4o mini TTS (steerable)" },
  { value: "tts-1", label: "TTS-1 (low latency)" },
  { value: "tts-1-hd", label: "TTS-1 HD" },
];

export const TTS_VOICES = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer"].map((v) => ({ value: v, label: v[0].toUpperCase() + v.slice(1) }));

export interface VoiceConfig {
  sttModel: string;
  ttsModel: string;
  voice: string;
  instructions: string;
  language: string;
}

/** The workflow's voice settings, or null when voice is off. */
export function voiceConfig(wf: Pick<Workflow, "nodes">): VoiceConfig | null {
  const input = wf.nodes.find((n) => n.type === "logic.input");
  const c = input?.data.config ?? {};
  if (!c.voice) return null;
  return {
    sttModel: String(c.sttModel || "gpt-4o-mini-transcribe"),
    ttsModel: String(c.ttsModel || "gpt-4o-mini-tts"),
    voice: String(c.ttsVoice || "coral"),
    instructions: String(c.ttsInstructions ?? ""),
    language: String(c.language ?? ""),
  };
}

/** Text-to-speech accepts at most 4096 characters per request. */
export const TTS_MAX_CHARS = 4096;
