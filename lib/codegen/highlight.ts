// Minimal, dependency-free syntax highlighter for the export preview.

export type Token = { t: string; c?: "k" | "s" | "n" | "c" | "f" | "p" };

const KEYWORDS = new Set(
  "import export from const let var function async await return if else for while of in new try catch finally throw default class extends typeof instanceof switch case break continue true false null undefined this type interface as satisfies keyof readonly unknown never".split(" "),
);

const JS = /(\/\/[^\n]*|\/\*[\s\S]*?\*\/)|(`(?:\\[\s\S]|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')|(\b\d[\d_.]*\b)|([A-Za-z_$][\w$]*)(?=\s*\()|([A-Za-z_$][\w$]*)|([{}()[\];,.:=<>+\-*/!?&|]+)/g;

const PY_KEYWORDS = new Set(
  "import from as def class return if elif else for while in not and or is None True False try except finally raise with async await yield lambda pass break continue global nonlocal assert del match case self".split(" "),
);
const PY = /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|[rbufRBUF]{0,2}"(?:\\.|[^"\\\n])*"|[rbufRBUF]{0,2}'(?:\\.|[^'\\\n])*')|(\b\d[\d_.]*\b)|(\b(?:def|class)\s+)([A-Za-z_]\w*)|([A-Za-z_]\w*)(?=\s*\()|([A-Za-z_]\w*)|([{}()[\];,.:=<>+\-*/!?&|@]+)/g;

export function tokenize(code: string, language: string): Token[][] {
  const lines = code.split("\n");
  if (language === "text") return lines.map((l) => [{ t: l }]);
  if (language === "python") return tokenizePython(code);
  if (language === "markdown") {
    return lines.map((l) => {
      if (/^#{1,6} /.test(l)) return [{ t: l, c: "k" }];
      if (/^\s*```/.test(l)) return [{ t: l, c: "c" }];
      if (/^\s*\|/.test(l)) return [{ t: l, c: "p" }];
      return splitInline(l);
    });
  }
  if (language === "shell") {
    return lines.map((l) => {
      if (/^\s*#/.test(l)) return [{ t: l, c: "c" }];
      const m = l.match(/^([A-Z0-9_]+)(=)(.*)$/);
      if (m) return [{ t: m[1], c: "f" }, { t: m[2], c: "p" }, { t: m[3], c: "s" }];
      return [{ t: l }];
    });
  }
  // JS / JSON: tokenise the whole text so multi-line strings and comments work.
  const out: Token[][] = [[]];
  let last = 0;
  const push = (t: string, c?: Token["c"]) => {
    const parts = t.split("\n");
    parts.forEach((p, i) => {
      if (i > 0) out.push([]);
      if (p) out[out.length - 1].push({ t: p, c });
    });
  };
  for (const m of code.matchAll(JS)) {
    if (m.index! > last) push(code.slice(last, m.index));
    const [full, comment, str, num, fn, ident, punct] = m;
    if (comment) push(full, "c");
    else if (str) push(full, language === "json" && /^\s*:/.test(code.slice(m.index! + full.length)) ? "f" : "s");
    else if (num) push(full, "n");
    else if (fn) push(full, KEYWORDS.has(fn) ? "k" : "f");
    else if (ident) push(full, KEYWORDS.has(ident) ? "k" : undefined);
    else if (punct) push(full, "p");
    last = m.index! + full.length;
  }
  if (last < code.length) push(code.slice(last));
  return out;
}

function tokenizePython(code: string): Token[][] {
  const out: Token[][] = [[]];
  let last = 0;
  const push = (t: string, c?: Token["c"]) => {
    const parts = t.split("\n");
    parts.forEach((p, i) => {
      if (i > 0) out.push([]);
      if (p) out[out.length - 1].push({ t: p, c });
    });
  };
  for (const m of code.matchAll(PY)) {
    if (m.index! > last) push(code.slice(last, m.index));
    const [full, comment, str, num, defkw, defname, fn, ident, punct] = m;
    if (comment) push(full, "c");
    else if (str) push(full, "s");
    else if (num) push(full, "n");
    else if (defkw) {
      push(defkw, "k");
      push(defname, "f");
    } else if (fn) push(full, PY_KEYWORDS.has(fn) ? "k" : "f");
    else if (ident) push(full, PY_KEYWORDS.has(ident) ? "k" : undefined);
    else if (punct) push(full, "p");
    last = m.index! + full.length;
  }
  if (last < code.length) push(code.slice(last));
  return out;
}

function splitInline(l: string): Token[] {  const tokens: Token[] = [];
  let last = 0;
  for (const m of l.matchAll(/`[^`]+`/g)) {
    if (m.index! > last) tokens.push({ t: l.slice(last, m.index) });
    tokens.push({ t: m[0], c: "s" });
    last = m.index! + m[0].length;
  }
  if (last < l.length) tokens.push({ t: l.slice(last) });
  return tokens;
}
