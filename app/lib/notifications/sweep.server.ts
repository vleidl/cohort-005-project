import { createHash, timingSafeEqual } from "node:crypto";
import type { MailTransport } from "~/lib/mailer.server";
import type { Db } from "~/db/types";
import { clearOldReadNotifications } from "./notifications.server";
import { sendDueNudges } from "./nudges.server";
import { sendDueEmails, type SendSummary } from "./outbox.server";

// ─── Sweep ───
// The scheduled work behind the authenticated sweep endpoint
// (app/routes/api.notifications.sweep.ts), called by any external cron. Safe
// to run any number of times, late or twice.
//
// Each step is added here: Nudges, then the 90-day clean-up, then draining
// the email outbox last so it also sends what the earlier steps created.

export type SweepSummary = {
  /** How many Nudges were sent. */
  nudged: number;
  /** How many read Notifications older than 90 days were deleted. */
  cleared: number;
  emails: SendSummary;
};

export async function runSweep(
  db: Db,
  now: Date,
  transport: MailTransport
): Promise<SweepSummary> {
  const nudged = sendDueNudges(db, now);
  const cleared = clearOldReadNotifications(db, now);
  const emails = await sendDueEmails(db, now, transport);
  return { nudged, cleared, emails };
}

/** The environment variable holding the sweep endpoint's bearer secret. */
export const SWEEP_SECRET_ENV = "NOTIFICATIONS_SWEEP_SECRET";

function digest(value: string) {
  return createHash("sha256").update(value).digest();
}

/**
 * Whether a request's Authorization header carries the sweep secret. With no
 * secret configured, nothing is authorised.
 */
export function isAuthorizedSweep(
  authorization: string | null,
  secret: string | undefined
): boolean {
  if (!secret || !authorization) return false;

  const match = /^Bearer (.+)$/.exec(authorization);
  if (!match) return false;

  // Compare digests so the comparison takes the same time whatever the input.
  return timingSafeEqual(digest(match[1]), digest(secret));
}
