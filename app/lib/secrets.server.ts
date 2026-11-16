// ─── Secrets ───
// Production secrets come from environment variables. Outside production a
// fixed development value stands in, so the app runs without any setup.
// In production a missing secret is an error, never a silent fallback.

function envSecret(name: string, developmentFallback: string): string {
  const value = process.env[name];
  if (value) return value;
  if (process.env.NODE_ENV === "production") {
    throw new Error(`The ${name} environment variable must be set.`);
  }
  return developmentFallback;
}

/** Signs the session cookie. */
export const SESSION_SECRET_ENV = "SESSION_SECRET";

export function sessionSecret(): string {
  return envSecret(SESSION_SECRET_ENV, "cadence-dev-secret");
}

/** Signs one-click email off-links. */
export const OFF_LINK_SECRET_ENV = "NOTIFICATIONS_OFF_LINK_SECRET";

export function offLinkSecret(): string {
  return envSecret(OFF_LINK_SECRET_ENV, "cadence-dev-off-link-secret");
}
