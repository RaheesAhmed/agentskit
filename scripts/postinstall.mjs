// Post-install fixes, run locally and on Vercel.
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// 1. Serve pdf-parse's browser worker so PDFs can be parsed client-side.
const worker = "node_modules/pdf-parse/dist/pdf-parse/web/pdf.worker.mjs";
if (existsSync(worker)) {
  mkdirSync("public", { recursive: true });
  copyFileSync(worker, "public/pdf.worker.mjs");
}

// 2. @langchain/langgraph-sdk vendors ESM dependencies (e.g. p-retry) under
//    dist/node_modules/.pnpm without their own package.json. Serverless
//    bundlers can lose the parent "type": "module", so Node then loads them
//    as CommonJS and crashes. Give each vendored package an explicit marker.
function markVendoredEsm(root) {
  const pnpm = join(root, "dist/node_modules/.pnpm");
  if (!existsSync(pnpm)) return;
  for (const entry of readdirSync(pnpm)) {
    const modules = join(pnpm, entry, "node_modules");
    if (!existsSync(modules)) continue;
    for (const name of readdirSync(modules)) {
      const dirs = name.startsWith("@") ? readdirSync(join(modules, name)).map((n) => join(modules, name, n)) : [join(modules, name)];
      for (const dir of dirs) {
        const pkg = join(dir, "package.json");
        if (!existsSync(pkg) && existsSync(join(dir, "index.js"))) {
          writeFileSync(pkg, JSON.stringify({ type: "module", main: "./index.js" }) + "\n");
        }
      }
    }
  }
}
const roots = ["node_modules/@langchain/langgraph-sdk"];
for (const parent of ["node_modules/deepagents/node_modules", "node_modules/@langchain/langgraph/node_modules", "node_modules/langchain/node_modules"]) {
  const r = join(parent, "@langchain/langgraph-sdk");
  if (existsSync(r)) roots.push(r);
}
roots.forEach(markVendoredEsm);
