import type { RunEvent, RunRequest } from "@/lib/runtime/events";

export const maxDuration = 300;

// Streams newline-delimited JSON events while the workflow executes: node
// progress, LLM tokens, tool calls and results. API keys arrive with the
// request, are used for this run only, and are never logged or stored.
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
  if (JSON.stringify(body.subworkflows ?? {}).length > 1_500_000) {
    return Response.json({ error: "Sub-workflows are too large" }, { status: 413 });
  }
  body.credentials ??= {};
  // Nesting depth is tracked by the server only.
  body.depth = 0;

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
        // Imported lazily so a dependency that fails to load is reported to
        // the user as a run error instead of an opaque 500.
        const { executeWorkflow } = await import("@/lib/runtime/execute");
        await executeWorkflow(body, emit, abort.signal);
      } catch (err) {
        console.error("[api/run]", err);
        emit({ type: "fatal", message: `The test runner failed to start: ${err instanceof Error ? err.message : String(err)}` });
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
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
