import { MemorySaver } from "@langchain/langgraph";

// Test runs are stateless HTTP requests, so an agent paused for approval
// travels to the browser and back as a serialized MemorySaver. Binary blobs
// (Uint8Array) are base64-encoded.

type Json = unknown;

function encode(v: Json): Json {
  if (v instanceof Uint8Array) return { __b64: Buffer.from(v).toString("base64") };
  if (Array.isArray(v)) return v.map(encode);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
  return v;
}

function decode(v: Json): Json {
  if (v && typeof v === "object" && !Array.isArray(v) && "__b64" in v) return new Uint8Array(Buffer.from(String((v as { __b64: string }).__b64), "base64"));
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]));
  return v;
}

export function serializeSaver(saver: MemorySaver): string {
  return JSON.stringify({ storage: encode(saver.storage), writes: encode(saver.writes) });
}

export function restoreSaver(serialized?: string): MemorySaver {
  const saver = new MemorySaver();
  if (!serialized) return saver;
  if (serialized.length > 5_000_000) throw new Error("The paused run is too large to resume.");
  const data = JSON.parse(serialized) as { storage: Json; writes: Json };
  saver.storage = decode(data.storage) as MemorySaver["storage"];
  saver.writes = decode(data.writes) as MemorySaver["writes"];
  return saver;
}
