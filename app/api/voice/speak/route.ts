// Text-to-speech for voice test runs: streams MP3 audio back to the browser.
// The caller's OpenAI key is used for this request only.

import { TTS_MAX_CHARS, TTS_MODELS, TTS_VOICES } from "@/lib/workflow/voice";

export const maxDuration = 60;

export async function POST(request: Request) {
  const key = request.headers.get("x-openai-key")?.trim();
  if (!key) return Response.json({ error: "Add your OPENAI_API_KEY to use voice." }, { status: 400 });
  let body: { text?: string; model?: string; voice?: string; instructions?: string };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Invalid JSON body." }, { status: 400 });
  }
  const text = String(body.text ?? "").trim().slice(0, TTS_MAX_CHARS);
  if (!text) return Response.json({ error: "Nothing to say." }, { status: 400 });
  const model = TTS_MODELS.some((m) => m.value === body.model) ? body.model! : "gpt-4o-mini-tts";
  const voice = TTS_VOICES.some((v) => v.value === body.voice) ? body.voice! : "coral";
  const instructions = model === "gpt-4o-mini-tts" ? String(body.instructions ?? "").slice(0, 1000) : "";

  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model, voice, input: text, response_format: "mp3", ...(instructions ? { instructions } : {}) }),
    signal: request.signal,
  });
  if (!res.ok || !res.body) {
    const err = await res.text();
    let message = err.slice(0, 300);
    try {
      message = (JSON.parse(err) as { error?: { message?: string } }).error?.message ?? message;
    } catch {}
    return Response.json({ error: message }, { status: res.status || 502 });
  }
  return new Response(res.body, { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store" } });
}
