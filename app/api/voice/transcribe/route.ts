// Speech-to-text for voice test runs. The caller's OpenAI key arrives in a
// header, is used for this request only and is never logged or stored.

export const maxDuration = 60;

const MAX_BYTES = 15 * 1024 * 1024;
const MODELS = new Set(["gpt-4o-mini-transcribe", "gpt-4o-transcribe", "whisper-1"]);

export async function POST(request: Request) {
  const key = request.headers.get("x-openai-key")?.trim();
  if (!key) return Response.json({ error: "Add your OPENAI_API_KEY to use voice." }, { status: 400 });
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return Response.json({ error: "Expected multipart form data." }, { status: 400 });
  }
  const file = form.get("file");
  if (!(file instanceof Blob) || file.size === 0) return Response.json({ error: "No audio received." }, { status: 400 });
  if (file.size > MAX_BYTES) return Response.json({ error: "Recording is too long (15 MB max)." }, { status: 413 });
  const model = String(form.get("model") ?? "gpt-4o-mini-transcribe");
  const language = String(form.get("language") ?? "").trim();

  const body = new FormData();
  body.set("file", file, (file as File).name || "speech.webm");
  body.set("model", MODELS.has(model) ? model : "gpt-4o-mini-transcribe");
  body.set("response_format", "json");
  if (/^[a-z]{2}$/i.test(language)) body.set("language", language.toLowerCase());

  const res = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${key}` }, body, signal: request.signal });
  if (!res.ok) return Response.json({ error: await openAiError(res) }, { status: res.status });
  const json = (await res.json()) as { text?: string };
  return Response.json({ text: json.text ?? "" });
}

async function openAiError(res: Response) {
  const text = await res.text();
  try {
    return (JSON.parse(text) as { error?: { message?: string } }).error?.message ?? text.slice(0, 300);
  } catch {
    return text.slice(0, 300);
  }
}
