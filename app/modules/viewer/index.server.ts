import { readViewer, type Viewer } from "./lib/viewer";

export type { Viewer } from "./lib/viewer";

/**
 * Turns a request into a Viewer: who is signed in (or nobody) and the country
 * they are in now (DevUI override, then the CDN header; ADR-0012). Read it once
 * per request and pass the Viewer, not the request, to other modules.
 */
export function getViewer(request: Request): Promise<Viewer> {
  return readViewer(request);
}
