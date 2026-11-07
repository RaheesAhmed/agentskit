import { Bot, Cpu, Search, MessagesSquare, LogIn, LogOut, Server, Check, Signpost } from "lucide-react";
import type { ReactNode } from "react";

function Card({ x, y, color, icon, title, sub, status, w = 200 }: { x: number; y: number; color: string; icon: ReactNode; title: string; sub: string; status?: boolean; w?: number }) {
  return (
    <div className="surface absolute rounded-xl" style={{ left: x, top: y, width: w }}>
      <div className="flex items-center gap-2 p-2.5">
        <div className="grid size-7 place-items-center rounded-lg text-white [&_svg]:size-3.5" style={{ background: color }}>
          {icon}
        </div>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] font-semibold">{title}</div>
          <div className="truncate text-[10.5px]" style={{ color }}>
            {sub}
          </div>
        </div>
        {status && <Check className="size-3.5 text-ok" />}
      </div>
    </div>
  );
}

/** A static, lightweight illustration of the builder for the landing page. */
export function HeroPreview() {
  return (
    <div className="surface relative overflow-hidden rounded-2xl shadow-[0_30px_80px_-20px_rgb(0_0_0/0.6),inset_0_1px_0_rgb(255_255_255/0.05)] ring-1 ring-white/[0.04]">
      <div className="flex h-10 items-center gap-2 border-b border-line px-3">
        <div className="flex gap-1.5">
          <span className="size-2.5 rounded-full bg-line-strong" />
          <span className="size-2.5 rounded-full bg-line-strong" />
          <span className="size-2.5 rounded-full bg-line-strong" />
        </div>
        <span className="ml-2 text-[12px] font-medium">Customer Support Agent</span>
        <span className="text-[11px] text-faint">· Saved</span>
        <div className="flex-1" />
        <span className="rounded-md border border-line px-2 py-0.5 text-[11px] text-muted">Test</span>
        <span className="rounded-md bg-accent px-2 py-0.5 text-[11px] font-medium text-white">Export</span>
      </div>
      <div className="flex">
        <div className="hidden w-40 shrink-0 space-y-1 border-r border-line p-2 sm:block">
          {[
            ["Agents", "var(--cat-agents)"],
            ["Models", "var(--cat-models)"],
            ["Memory", "var(--cat-memory)"],
            ["Tools", "var(--cat-tools)"],
            ["MCP", "var(--cat-mcp)"],
            ["Knowledge & RAG", "var(--cat-rag)"],
            ["Logic & Flow", "var(--cat-logic)"],
            ["Skills & Plugins", "var(--cat-skills)"],
          ].map(([l, c]) => (
            <div key={l} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-[11px] text-muted">
              <span className="size-1.5 rounded-full" style={{ background: c }} />
              {l}
            </div>
          ))}
        </div>
        <div className="dot-grid relative h-[300px] sm:h-[360px] lg:h-[400px] flex-1 overflow-hidden bg-canvas">
          <div className="absolute top-0 left-0 origin-top-left scale-[0.62] sm:scale-[0.78] lg:scale-[0.9]" style={{ width: 900, height: 420 }}>
            <svg className="absolute inset-0" width={900} height={420} aria-hidden>
              <g fill="none" strokeWidth={1.75}>
                <path d="M190 90 C 230 90, 230 90, 260 90" stroke="var(--ok)" />
                <path d="M460 80 C 510 80, 510 40, 560 40" stroke="var(--ok)" />
                <path d="M460 100 C 510 100, 510 200, 560 200" stroke="var(--line-strong)" />
                <path d="M760 40 C 800 40, 800 120, 830 120" stroke="var(--accent)" strokeDasharray="6 4" />
                <path d="M760 200 C 800 200, 800 120, 830 120" stroke="var(--line-strong)" />
                <path d="M360 300 C 360 220, 360 200, 360 130" stroke="var(--line-strong)" strokeDasharray="5 4" />
                <path d="M360 300 C 500 260, 620 160, 660 80" stroke="var(--line-strong)" strokeDasharray="5 4" />
                <path d="M600 300 C 620 200, 640 120, 660 80" stroke="var(--line-strong)" strokeDasharray="5 4" />
                <path d="M800 300 C 760 260, 700 260, 660 240" stroke="var(--line-strong)" strokeDasharray="5 4" />
              </g>
            </svg>
            <Card x={10} y={64} color="var(--cat-logic)" icon={<LogIn />} title="Input" sub="User message" status w={180} />
            <Card x={260} y={64} color="var(--cat-logic)" icon={<Signpost />} title="Intent Router" sub="billing · technical" status />
            <Card x={560} y={14} color="var(--cat-agents)" icon={<Bot />} title="Billing Agent" sub="Tool Calling Agent" status />
            <Card x={560} y={174} color="var(--cat-agents)" icon={<Bot />} title="Technical Agent" sub="AI Agent" />
            <Card x={830} y={94} color="var(--cat-logic)" icon={<LogOut />} title="Output" sub="Final text" w={150} />
            <Card x={260} y={300} color="var(--cat-models)" icon={<Cpu />} title="OpenAI" sub="gpt-5.5-mini · temp 0" />
            <Card x={500} y={300} color="var(--cat-tools)" icon={<Search />} title="Order Lookup" sub="HTTP Request" w={180} />
            <Card x={700} y={300} color="var(--cat-memory)" icon={<MessagesSquare />} title="Conversation Memory" sub="MemorySaver" />
            <Card x={20} y={300} color="var(--cat-mcp)" icon={<Server />} title="Docs MCP" sub="docs.langchain.com/mcp" />
          </div>
        </div>
      </div>
    </div>
  );
}
