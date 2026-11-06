// Copies pdf-parse's browser worker into /public so PDFs can be parsed client-side.
import { copyFileSync, existsSync, mkdirSync } from "node:fs";

const src = "node_modules/pdf-parse/dist/pdf-parse/web/pdf.worker.mjs";
if (existsSync(src)) {
  mkdirSync("public", { recursive: true });
  copyFileSync(src, "public/pdf.worker.mjs");
}
