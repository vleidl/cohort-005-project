// ─── Draining the outbox after actions ───
// Email copies are sent right after the action that queued them commits (see
// ./outbox.server.ts). Rather than each route remembering to start the drain,
// the root route's middleware starts it after every action: any request that
// isn't a page or data load. Services commit their transactions before the
// action returns, so the drain always sees what the action queued. Actions
// that queued nothing cost one query that finds nothing due.

const READS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Middleware that calls `drain`, without waiting for it, once an action has
 * finished, whether it succeeded or failed.
 */
export function drainAfterActions(drain: () => void) {
  return async function drainAfterAction(
    { request }: { request: Request },
    next: () => Promise<Response>
  ): Promise<Response> {
    try {
      return await next();
    } finally {
      if (!READS.has(request.method)) drain();
    }
  };
}
