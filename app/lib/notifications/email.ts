import type { NotificationKind } from "~/db/schema";
import {
  KINDS,
  renderNotification,
  type NotificationTopic,
  type TextSegment,
} from "./catalogue";
import { offLinkUrl } from "./off-links.server";

// ─── Email copies ───
// The email copy of a Notification, in "Plain report" style: the subject is
// the in-app sentence; the body repeats it with full context, adds at most one
// extra line, then the link. No greeting, no sign-off, no quoted text.
// Rendered from `kind` + `data` at send time, like the in-app row.

/** Cadence's public address, for links in emails. */
export function siteUrl(): string {
  return (process.env.CADENCE_URL ?? "http://localhost:5173").replace(/\/$/, "");
}

/**
 * The email link of a Notification. It goes through Cadence, which marks the
 * Notification read for its signed-in recipient and then redirects to where
 * it leads.
 */
export function emailLinkPath(notificationId: number): string {
  return `/notifications/${notificationId}/open`;
}

const SETTINGS_PATH = "/settings#notifications";

const ALWAYS_EMAILED_FOOTER =
  "We always email you about refunds, because they change what you paid for or can access.";

/** The off-link's words. The Nudges switch stops Nudges in the app too. */
function offLinkLabel(topic: NotificationTopic, switchLabel: string): string {
  return topic === "nudges"
    ? "Stop sending me these nudges (in the app too)"
    : `Stop emailing me about ${switchLabel}`;
}

function plainText(segments: TextSegment[]): string {
  return segments.map((segment) => segment.text).join("");
}

export type EmailCopyContent = {
  subject: string;
  body: string;
  /** Extra email headers: the one-click unsubscribe pair, when switchable. */
  headers: Record<string, string>;
};

/**
 * The email copy of a Notification for its recipient. A kind that can be
 * switched off carries a signed one-click off-link for that recipient, in the
 * footer and as the List-Unsubscribe headers (RFC 8058).
 */
export function renderEmailCopy(
  kind: NotificationKind,
  data: unknown,
  notificationId: number,
  recipientUserId: number,
  site: string = siteUrl(),
  offLinkSecret?: string
): EmailCopyContent {
  const rendered = renderNotification(kind, data);
  const subject = plainText(rendered.text);
  const info = KINDS[kind];
  const offLink = offLinkUrl(recipientUserId, info.topic, site, offLinkSecret);

  const footer = [
    ...(info.alwaysEmailed ? [ALWAYS_EMAILED_FOOTER] : []),
    ...(offLink ? [`${offLinkLabel(info.topic, info.switchLabel)}: ${offLink}`] : []),
    `Notification settings: ${site}${SETTINGS_PATH}`,
  ];

  const headers: Record<string, string> = offLink
    ? {
        "List-Unsubscribe": `<${offLink}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      }
    : {};

  const body = [
    rendered.emailSentence ?? `${subject}.`,
    ...(rendered.emailExtraLine ? [rendered.emailExtraLine] : []),
    "",
    `${rendered.actionLabel}: ${site}${emailLinkPath(notificationId)}`,
    "",
    "—",
    ...footer,
  ].join("\n");

  return { subject, body, headers };
}
