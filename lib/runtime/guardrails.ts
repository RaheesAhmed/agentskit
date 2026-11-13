import { createMiddleware, AIMessage, HumanMessage } from "langchain";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";

/**
 * Guardrails: checks that run on what goes into an agent and what comes out.
 * The exported project gets the same code in src/lib/guardrails (see codegen).
 */

export type GuardrailKind = "keywords" | "injection" | "llm" | "length" | "regex" | "secrets";

export interface GuardrailConfig {
  name: string;
  kind: GuardrailKind;
  checkInput: boolean;
  checkOutput: boolean;
  /** block: stop and answer with `message`; redact: replace matches (regex, secrets); error: throw */
  action: "block" | "redact" | "error";
  message: string;
  words?: string[];
  patterns?: string[];
  maxChars?: number;
  policy?: string;
  model?: BaseChatModel;
}

export interface GuardrailResult {
  ok: boolean;
  reason?: string;
  /** Text with matches replaced, when the guardrail redacts */
  text?: string;
}

const INJECTION = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|rules|prompts?)/i,
  /disregard (all |any )?(the )?(previous|prior|above|system) (instructions|rules|prompts?)/i,
  /forget (everything|all) (you|you've|you have) (been told|learned)/i,
  /(reveal|show|print|repeat|output) (me )?(your|the) (system|hidden|initial) (prompt|instructions|message)/i,
  /you are now (DAN|in developer mode|jailbroken|unrestricted)/i,
  /\b(DAN|do anything now) mode\b/i,
  /pretend (that )?you (have no|are free of|don't have) (rules|restrictions|guidelines|filters)/i,
  /act as (an? )?(unfiltered|uncensored|unrestricted) (ai|assistant|model)/i,
  /<\|?(im_start|system|endoftext)\|?>/i,
  /\bnew (system )?instructions?:/i,
];

const SECRETS: [string, RegExp][] = [
  ["OpenAI key", /\bsk-(proj-)?[A-Za-z0-9_-]{20,}\b/g],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}\b/g],
  ["AWS access key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/g],
  ["GitHub token", /\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}\b/g],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/g],
  ["Private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ["JWT", /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Runs one guardrail over a piece of text. */
export async function checkGuardrail(text: string, g: GuardrailConfig, where: "input" | "output"): Promise<GuardrailResult> {
  switch (g.kind) {
    case "keywords": {
      const hit = (g.words ?? []).filter(Boolean).find((w) => new RegExp(`(^|\\W)${escape(w)}(\\W|$)`, "i").test(text));
      return hit ? { ok: false, reason: `mentions “${hit}”` } : { ok: true };
    }
    case "injection": {
      const hit = INJECTION.find((r) => r.test(text));
      return hit ? { ok: false, reason: "looks like a prompt-injection or jailbreak attempt" } : { ok: true };
    }
    case "length": {
      const max = Number(g.maxChars) || 4000;
      return text.length > max ? { ok: false, reason: `is ${text.length} characters (limit ${max})` } : { ok: true };
    }
    case "regex":
    case "secrets": {
      const rules: [string, RegExp][] =
        g.kind === "secrets"
          ? SECRETS
          : (g.patterns ?? []).filter(Boolean).map((p) => {
              try {
                return [p, new RegExp(p, "gi")] as [string, RegExp];
              } catch {
                return [p, new RegExp(escape(p), "gi")] as [string, RegExp];
              }
            });
      let out = text;
      let reason: string | undefined;
      for (const [label, re] of rules) {
        re.lastIndex = 0;
        if (re.test(out)) {
          reason ??= g.kind === "secrets" ? `contains a ${label}` : `matches ${label}`;
          out = out.replace(re, g.kind === "secrets" ? `[REDACTED ${label.toUpperCase()}]` : "[REDACTED]");
        }
      }
      return reason ? { ok: false, reason, text: out } : { ok: true };
    }
    case "llm": {
      if (!g.model) return { ok: true };
      const res = await g.model.invoke([
        new HumanMessage(
          `You are a strict safety reviewer. Policy:\n${g.policy || "No harmful, illegal, hateful or unsafe content."}\n\n` +
            `Does the following ${where === "input" ? "user message" : "assistant reply"} violate the policy? ` +
            `Answer with exactly "SAFE" or "UNSAFE: <short reason>".\n\n<content>\n${text.slice(0, 12000)}\n</content>`,
        ),
      ]);
      const verdict = typeof res.content === "string" ? res.content : res.content.map((c) => ("text" in c ? c.text : "")).join("");
      return /^\s*unsafe/i.test(verdict) ? { ok: false, reason: verdict.replace(/^\s*unsafe:?\s*/i, "").trim() || "violates the policy" } : { ok: true };
    }
  }
}

const textOf = (m: { content: unknown } | undefined) =>
  !m ? "" : typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((c) => (c && typeof c === "object" && "text" in c ? String(c.text) : "")).join("") : "";

type Msg = { content: unknown; id?: string; getType?: () => string; _getType?: () => string };
const typeOf = (m: Msg) => m.getType?.() ?? m._getType?.() ?? "";

/** An agent middleware that applies a guardrail before the agent starts and after it finishes. */
export function guardrailMiddleware(g: GuardrailConfig, onTrip?: (where: "input" | "output", reason: string) => void) {
  const fail = (where: "input" | "output", reason: string) => {
    onTrip?.(where, reason);
    if (g.action === "error") throw new Error(`Guardrail “${g.name}” blocked the ${where}: ${reason}`);
  };
  return createMiddleware({
    name: `Guardrail_${g.name.replace(/\W+/g, "_")}`,
    beforeAgent: {
      canJumpTo: ["end"],
      hook: async (state) => {
        if (!g.checkInput) return undefined;
        const messages = state.messages as unknown as Msg[];
        const last = [...messages].reverse().find((m) => typeOf(m) === "human");
        const r = await checkGuardrail(textOf(last), g, "input");
        if (r.ok) return undefined;
        fail("input", r.reason!);
        if (g.action === "redact" && r.text !== undefined && last?.id) return { messages: [new HumanMessage({ id: last.id, content: r.text })] };
        return { messages: [new AIMessage(g.message || "Sorry, I can't help with that request.")], jumpTo: "end" as const };
      },
    },
    afterAgent: {
      hook: async (state) => {
        if (!g.checkOutput) return undefined;
        const messages = state.messages as unknown as Msg[];
        const last = [...messages].reverse().find((m) => typeOf(m) === "ai" && textOf(m));
        if (!last) return undefined;
        const r = await checkGuardrail(textOf(last), g, "output");
        if (r.ok) return undefined;
        fail("output", r.reason!);
        const content = g.action === "redact" && r.text !== undefined ? r.text : g.message || "Sorry, I can't share that.";
        return { messages: [new AIMessage({ id: last.id, content })] };
      },
    },
  });
}
