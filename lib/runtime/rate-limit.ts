import { createMiddleware } from "langchain";

/**
 * Limits model calls to `perMinute` in any rolling minute; extra calls wait
 * their turn instead of failing. The same code is exported with the project.
 */
export function rateLimitMiddleware(perMinute: number) {
  const calls: number[] = [];
  return createMiddleware({
    name: "RateLimit",
    wrapModelCall: async (request, handler) => {
      for (;;) {
        const now = Date.now();
        while (calls.length && now - calls[0] >= 60_000) calls.shift();
        if (calls.length < perMinute) break;
        await new Promise((resolve) => setTimeout(resolve, 60_000 - (now - calls[0]) + 10));
      }
      calls.push(Date.now());
      return handler(request);
    },
  });
}
