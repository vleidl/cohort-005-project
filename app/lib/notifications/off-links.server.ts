import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { users } from "~/db/schema";
import { offLinkSecret } from "~/lib/secrets.server";
import {
  notificationTopicSchema,
  TOPICS,
  type NotificationTopic,
} from "./catalogue";
import type { Queryable } from "~/db/types";
import { isSwitchableTopic, setTopic } from "./preferences.server";

// ─── One-click off-links ───
// "Stop emailing me about …" links in email footers. Each is a stateless HMAC
// over (user, topic): no table, no expiry. Following one switches that topic
// off without signing in; following it again changes nothing.

/** The page an off-link opens. Outside the app layout: no session needed. */
export const OFF_LINK_PATH = "/email-off";

function sign(userId: number, topic: NotificationTopic, secret: string) {
  return createHmac("sha256", secret)
    .update(`${userId}:${topic}`)
    .digest("hex");
}

/**
 * The signed off-link for a person's topic. Null for an always-emailed kind,
 * which can't be switched off.
 */
export function offLinkUrl(
  userId: number,
  topic: NotificationTopic,
  site: string,
  secret: string = offLinkSecret()
): string | null {
  if (!isSwitchableTopic(topic)) return null;
  const params = new URLSearchParams({
    user: String(userId),
    topic,
    sig: sign(userId, topic, secret),
  });
  return `${site}${OFF_LINK_PATH}?${params}`;
}

const offLinkSchema = z.object({
  user: z.coerce.number().int().positive(),
  topic: notificationTopicSchema,
  sig: z.string().regex(/^[0-9a-f]{64}$/),
});

export type FollowOffLinkResult =
  | {
      ok: true;
      label: string;
      /** The topic is stopped in the app too, not just by email (Nudges). */
      bothChannels: boolean;
    }
  | { ok: false };

/**
 * Verifies an off-link's parameters and, when its signature holds, switches
 * that topic off for that person.
 */
export function followOffLink(
  db: Queryable,
  params: URLSearchParams,
  secret: string = offLinkSecret()
): FollowOffLinkResult {
  const parsed = offLinkSchema.safeParse(Object.fromEntries(params));
  if (!parsed.success) return { ok: false };
  const { user, topic, sig } = parsed.data;

  const expected = Buffer.from(sign(user, topic, secret), "hex");
  const given = Buffer.from(sig, "hex");
  if (!timingSafeEqual(expected, given)) return { ok: false };
  if (!isSwitchableTopic(topic)) return { ok: false };

  // A validly signed link can outlive its person.
  const person = db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, user))
    .get();
  if (!person) return { ok: false };

  setTopic(db, user, topic, false);
  const { label, bothChannels } = TOPICS[topic];
  return { ok: true, label, bothChannels };
}
