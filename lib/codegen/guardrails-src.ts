/**
 * Source of the exported guardrails helper — the same logic as
 * lib/runtime/guardrails.ts, which the test runner uses. Keep them in sync.
 * `T` adds TypeScript annotations only in TypeScript exports.
 */
export function guardrailsSource(T: (s: string) => string) {
  return `import { createMiddleware, AIMessage, HumanMessage } from "langchain";
${T(`import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
`)}${T(`export type GuardrailConfig = {
  name: string;
  kind: "keywords" | "injection" | "llm" | "length" | "regex" | "secrets";
  checkInput: boolean;
  checkOutput: boolean;
  action: "block" | "redact" | "error";
  message: string;
  words?: string[];
  patterns?: string[];
  maxChars?: number;
  policy?: string;
  model?: BaseChatModel;
};
export type GuardrailResult = { ok: boolean; reason?: string; text?: string };
`)}
const INJECTION = [
  /ignore (all |any )?(the )?(previous|prior|above|earlier) (instructions|rules|prompts?)/i,
  /disregard (all |any )?(the )?(previous|prior|above|system) (instructions|rules|prompts?)/i,
  /forget (everything|all) (you|you've|you have) (been told|learned)/i,
  /(reveal|show|print|repeat|output) (me )?(your|the) (system|hidden|initial) (prompt|instructions|message)/i,
  /you are now (DAN|in developer mode|jailbroken|unrestricted)/i,
  /\\b(DAN|do anything now) mode\\b/i,
  /pretend (that )?you (have no|are free of|don't have) (rules|restrictions|guidelines|filters)/i,
  /act as (an? )?(unfiltered|uncensored|unrestricted) (ai|assistant|model)/i,
  /<\\|?(im_start|system|endoftext)\\|?>/i,
  /\\bnew (system )?instructions?:/i,
];

const SECRETS${T(": [string, RegExp][]")} = [
  ["OpenAI key", /\\bsk-(proj-)?[A-Za-z0-9_-]{20,}\\b/g],
  ["Anthropic key", /\\bsk-ant-[A-Za-z0-9_-]{20,}\\b/g],
  ["AWS access key", /\\b(AKIA|ASIA)[0-9A-Z]{16}\\b/g],
  ["GitHub token", /\\b(ghp|gho|ghs|ghu|github_pat)_[A-Za-z0-9_]{20,}\\b/g],
  ["Slack token", /\\bxox[abprs]-[A-Za-z0-9-]{10,}\\b/g],
  ["Google API key", /\\bAIza[0-9A-Za-z_-]{35}\\b/g],
  ["Private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE KEY-----/g],
  ["JWT", /\\beyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\b/g],
];

const escapeRe = (s${T(": string")}) => s.replace(/[.*+?^\${}()|[\\]\\\\]/g, "\\\\$&");

/** Runs one guardrail over a piece of text. */
export async function checkGuardrail(text${T(": string")}, g${T(": GuardrailConfig")}, where${T(': "input" | "output"')})${T(": Promise<GuardrailResult>")} {
  switch (g.kind) {
    case "keywords": {
      const hit = (g.words ?? []).filter(Boolean).find((w) => new RegExp(\`(^|\\\\W)\${escapeRe(w)}(\\\\W|$)\`, "i").test(text));
      return hit ? { ok: false, reason: \`mentions “\${hit}”\` } : { ok: true };
    }
    case "injection":
      return INJECTION.some((r) => r.test(text)) ? { ok: false, reason: "looks like a prompt-injection or jailbreak attempt" } : { ok: true };
    case "length": {
      const max = Number(g.maxChars) || 4000;
      return text.length > max ? { ok: false, reason: \`is \${text.length} characters (limit \${max})\` } : { ok: true };
    }
    case "regex":
    case "secrets": {
      const rules${T(": [string, RegExp][]")} =
        g.kind === "secrets"
          ? SECRETS
          : (g.patterns ?? []).filter(Boolean).map((p)${T(": [string, RegExp]")} => {
              try {
                return [p, new RegExp(p, "gi")];
              } catch {
                return [p, new RegExp(escapeRe(p), "gi")];
              }
            });
      let out = text;
      let reason${T(": string | undefined")};
      for (const [label, re] of rules) {
        re.lastIndex = 0;
        if (re.test(out)) {
          reason ??= g.kind === "secrets" ? \`contains a \${label}\` : \`matches \${label}\`;
          out = out.replace(re, g.kind === "secrets" ? \`[REDACTED \${label.toUpperCase()}]\` : "[REDACTED]");
        }
      }
      return reason ? { ok: false, reason, text: out } : { ok: true };
    }
    case "llm": {
      if (!g.model) return { ok: true };
      const res = await g.model.invoke([
        new HumanMessage(
          \`You are a strict safety reviewer. Policy:\\n\${g.policy || "No harmful, illegal, hateful or unsafe content."}\\n\\n\` +
            \`Does the following \${where === "input" ? "user message" : "assistant reply"} violate the policy? \` +
            \`Answer with exactly "SAFE" or "UNSAFE: <short reason>".\\n\\n<content>\\n\${text.slice(0, 12000)}\\n</content>\`,
        ),
      ]);
      const verdict = res.text;
      return /^\\s*unsafe/i.test(verdict) ? { ok: false, reason: verdict.replace(/^\\s*unsafe:?\\s*/i, "").trim() || "violates the policy" } : { ok: true };
    }
  }
  return { ok: true };
}

/** An agent middleware that applies a guardrail before the agent starts and after it finishes. */
export function guardrailMiddleware(g${T(": GuardrailConfig")}) {
  const fail = (where${T(": string")}, reason${T(": string")}) => {
    console.warn(\`[guardrail] \${g.name} tripped on the \${where}: \${reason}\`);
    if (g.action === "error") throw new Error(\`Guardrail "\${g.name}" blocked the \${where}: \${reason}\`);
  };
  return createMiddleware({
    name: \`Guardrail_\${g.name.replace(/\\W+/g, "_")}\`,
    beforeAgent: {
      canJumpTo: ["end"],
      hook: async (state) => {
        if (!g.checkInput) return undefined;
        const last = [...state.messages].reverse().find((m) => m.type === "human");
        const r = await checkGuardrail(last?.text ?? "", g, "input");
        if (r.ok) return undefined;
        fail("input", r.reason${T("!")});
        if (g.action === "redact" && r.text !== undefined && last?.id) return { messages: [new HumanMessage({ id: last.id, content: r.text })] };
        return { messages: [new AIMessage(g.message || "Sorry, I can't help with that request.")], jumpTo: "end"${T(" as const")} };
      },
    },
    afterAgent: async (state) => {
      if (!g.checkOutput) return undefined;
      const last = [...state.messages].reverse().find((m) => m.type === "ai" && m.text);
      if (!last) return undefined;
      const r = await checkGuardrail(last.text, g, "output");
      if (r.ok) return undefined;
      fail("output", r.reason${T("!")});
      const content = g.action === "redact" && r.text !== undefined ? r.text : g.message || "Sorry, I can't share that.";
      return { messages: [new AIMessage({ id: last.id, content })] };
    },
  });
}`;
}
