"use client";

import { memo, useMemo } from "react";
import { tokenize } from "@/lib/codegen/highlight";

export const CodeView = memo(function CodeView({ code, language }: { code: string; language: string }) {
  const lines = useMemo(() => tokenize(code, language), [code, language]);
  return (
    <pre className="min-w-max py-3 font-mono text-[12.5px] leading-[1.65]">
      <code>
        {lines.map((line, i) => (
          <div key={i} className="flex px-4 hover:bg-hover/50">
            <span className="mr-5 inline-block w-8 shrink-0 text-right text-faint select-none">{i + 1}</span>
            <span className="whitespace-pre">
              {line.length === 0 ? " " : line.map((tok, j) => (tok.c ? <span key={j} className={`tok-${tok.c}`}>{tok.t}</span> : tok.t))}
            </span>
          </div>
        ))}
      </code>
    </pre>
  );
});
