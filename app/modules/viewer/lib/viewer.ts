import { getCurrentUserId } from "~/lib/session";
import { resolveCountry } from "~/lib/country.server";

/**
 * The person behind a request: who they are (null when signed out) and the
 * country they are in right now (null when unknown). Identity and location
 * only, no user record and no role.
 */
export type Viewer = {
  userId: number | null;
  country: string | null;
};

export async function readViewer(request: Request): Promise<Viewer> {
  const [userId, country] = await Promise.all([
    getCurrentUserId(request),
    resolveCountry(request),
  ]);
  return { userId, country };
}
