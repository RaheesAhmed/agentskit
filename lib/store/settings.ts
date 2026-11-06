"use client";

import { createLocalStore } from "./local";

export type ThemePref = "system" | "light" | "dark";

export interface Settings {
  theme: ThemePref;
  snapToGrid: boolean;
  showMinimap: boolean;
  autosave: boolean;
  confirmDelete: boolean;
  edgeStyle: "smooth" | "bezier" | "step";
  defaultProvider: string;
  defaultModel: string;
  /** Non-secret integration preferences. API keys are never stored here. */
  tavilyEnabled: boolean;
  mcpDefaultUrl: string;
}

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  snapToGrid: true,
  showMinimap: true,
  autosave: true,
  confirmDelete: true,
  edgeStyle: "smooth",
  defaultProvider: "openai",
  defaultModel: "gpt-5.5-mini",
  tavilyEnabled: true,
  mcpDefaultUrl: "https://docs.langchain.com/mcp",
};

const store = createLocalStore<Partial<Settings>>("agentskit:settings", {});

export function useSettings(): Settings {
  const s = store.useValue();
  return { ...DEFAULT_SETTINGS, ...s };
}

export function getSettings(): Settings {
  return { ...DEFAULT_SETTINGS, ...store.get() };
}

export function updateSettings(patch: Partial<Settings>) {
  store.update((s) => ({ ...s, ...patch }));
  if (patch.theme) applyTheme(patch.theme);
}

export function resetSettings() {
  store.reset();
  applyTheme("system");
}

export function applyTheme(theme: ThemePref) {
  const dark = theme === "dark" || (theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
}

/**
 * Credentials for the in-app test runner. Held in memory only (cleared on
 * reload) unless the user opts into sessionStorage for the current tab.
 * They are never written to localStorage and never put in exported code.
 */
const secrets = new Map<string, string>();
const SESSION_KEY = "agentskit:session-keys";
const secretListeners = new Set<() => void>();
let secretsVersion = 0;

function loadSessionSecrets() {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (raw) for (const [k, v] of Object.entries(JSON.parse(raw) as Record<string, string>)) secrets.set(k, v);
  } catch {}
}
let loaded = false;

export const secretStore = {
  get(name: string) {
    if (!loaded && typeof window !== "undefined") {
      loaded = true;
      loadSessionSecrets();
    }
    return secrets.get(name) ?? "";
  },
  set(name: string, value: string, rememberForTab: boolean) {
    if (value) secrets.set(name, value);
    else secrets.delete(name);
    try {
      if (rememberForTab) sessionStorage.setItem(SESSION_KEY, JSON.stringify(Object.fromEntries(secrets)));
      else sessionStorage.removeItem(SESSION_KEY);
    } catch {}
    secretsVersion++;
    secretListeners.forEach((l) => l());
  },
  all() {
    if (!loaded && typeof window !== "undefined") {
      loaded = true;
      loadSessionSecrets();
    }
    return Object.fromEntries(secrets);
  },
  clear() {
    secrets.clear();
    try {
      sessionStorage.removeItem(SESSION_KEY);
    } catch {}
    secretsVersion++;
    secretListeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    secretListeners.add(l);
    return () => secretListeners.delete(l);
  },
  version: () => secretsVersion,
};
