"use client";

// Uploaded documents live in IndexedDB (projects only keep small references),
// so large files don't hit localStorage limits.

import type { UploadRef } from "../workflow/types";
import { uid } from "../utils";

const DB = "agentskit-files";
const STORE = "files";

export interface StoredFile extends UploadRef {
  text: string;
  createdAt: number;
}

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const req = fn(t.objectStore(STORE));
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const ACCEPT = ".pdf,.txt,.md,.markdown,.csv,.json,.html,.htm,.xml,.yaml,.yml,.log,.ts,.js,.py";

/** Reads a File into plain text (PDFs are parsed in the browser). */
export async function extractText(file: File): Promise<string> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (isPdf) {
    const { PDFParse } = await import("pdf-parse");
    PDFParse.setWorker("/pdf.worker.mjs");
    const parser = new PDFParse({ data: new Uint8Array(await file.arrayBuffer()) });
    try {
      const result = await parser.getText();
      return result.text;
    } finally {
      await parser.destroy();
    }
  }
  const text = await file.text();
  if (/\.html?$/i.test(file.name)) {
    return text
      .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }
  return text;
}

export async function saveUpload(file: File): Promise<UploadRef> {
  if (file.size > MAX_FILE_BYTES) throw new Error(`${file.name} is larger than 25 MB.`);
  const text = await extractText(file);
  if (!text.trim()) throw new Error(`No text could be extracted from ${file.name}. Scanned PDFs need OCR first.`);
  const stored: StoredFile = { id: uid("file"), name: file.name, size: file.size, type: file.type || "text/plain", chars: text.length, text, createdAt: Date.now() };
  await tx("readwrite", (s) => s.put(stored));
  return { id: stored.id, name: stored.name, size: stored.size, type: stored.type, chars: stored.chars };
}

export async function getUpload(id: string): Promise<StoredFile | undefined> {
  return tx("readonly", (s) => s.get(id) as IDBRequest<StoredFile | undefined>);
}

export async function getUploads(ids: string[]): Promise<Record<string, StoredFile>> {
  const out: Record<string, StoredFile> = {};
  for (const id of new Set(ids)) {
    const f = await getUpload(id);
    if (f) out[id] = f;
  }
  return out;
}

export async function putUploads(files: StoredFile[]) {
  for (const f of files) await tx("readwrite", (s) => s.put(f));
}

export async function allUploads(): Promise<StoredFile[]> {
  return tx("readonly", (s) => s.getAll() as IDBRequest<StoredFile[]>);
}

export async function clearUploads() {
  await tx("readwrite", (s) => s.clear());
}

/** Upload ids referenced anywhere in a workflow. */
export function uploadIdsIn(nodes: { data: { config: Record<string, unknown> } }[]) {
  return nodes.flatMap((n) => ((n.data.config.uploads as UploadRef[] | undefined) ?? []).map((u) => u.id));
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
