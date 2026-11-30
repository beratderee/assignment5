// Berat Dere - 2023502168
// Bonus 10: one JSON log line per request, and a request id on every response.
import type { MiddlewareHandler } from "hono";
import type { AuthEnv } from "./auth.ts";

/**
 * Give every request an id (x-request-id header, also in 404 and 500 bodies) and,
 * when `log` is true, print one JSON line after the route has answered.
 * Only method, path (without the query string), status and time are logged, so a
 * password from a body or a token from a header or query never reaches the log.
 */
export function requestLog(log: boolean): MiddlewareHandler<AuthEnv> {
  return async (c, next) => {
    const requestId = crypto.randomUUID();
    const start = performance.now();
    c.set("requestId", requestId);

    await next(); // run the route first, then log

    // A WebSocket upgrade (Bonus 13) answers with headers that cannot be changed.
    try {
      c.header("x-request-id", requestId);
    } catch {
      // nothing to add to an upgrade response
    }
    if (log) {
      console.log(JSON.stringify({
        time: new Date().toISOString(),
        requestId,
        method: c.req.method,
        path: c.req.path,
        status: c.res.status,
        ms: Math.round(performance.now() - start),
      }));
    }
  };
}
