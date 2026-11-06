import { executeWorkflow } from "@/lib/runtime/execute";
import type { RunEvent, RunRequest } from "@/lib/runtime/events";

export const maxDuration = 300;

// Streams newline-delimited JSON events while the workflow executes.
// API keys arrive with the request, are used for this run only, and are
// never logged or stored.
export async function POST(request: Request) {
  let body: RunRequest;
  try {
    body = (await request.json()) as RunRequest;
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body?.workflow?.nodes || typeof body.input !== "string") {
    return Response.json({ error: "Expected { workflow, input, credentials }" }, { status: 400 });
  }
  if (JSON.stringify(body.workflow).length > 500_000) {
    return Response.json({ error: "Workflow is too large" }, { status: 413 });
  }
  body.credentials ??= {};

  const encoder = new TextEncoder();
  const abort = new AbortController();
  request.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: RunEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          /* client went away */
        }
      };
      try {
        await executeWorkflow(body, emit, abort.signal);
      } catch (err) {
        emit({ type: "fatal", message: err instanceof Error ? err.message : String(err) });
      } finally {
        try {
          controller.close();
        } catch {}
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
}
