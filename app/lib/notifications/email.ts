import type { NotificationKind } from "~/db/schema";
import { KINDS, renderNotification, type TextSegment } from "./catalogue";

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

function plainText(segments: TextSegment[]): string {
  return segments.map((segment) => segment.text).join("");
}

export type EmailCopyContent = { subject: string; body: string };

export function renderEmailCopy(
  kind: NotificationKind,
  data: unknown,
  notificationId: number,
  site: string = siteUrl()
): EmailCopyContent {
  const rendered = renderNotification(kind, data);
  const subject = plainText(rendered.text);

  const footer = [
    ...(KINDS[kind].alwaysEmailed ? [ALWAYS_EMAILED_FOOTER] : []),
    `Notification settings: ${site}${SETTINGS_PATH}`,
  ];

  const body = [
    rendered.emailSentence ?? `${subject}.`,
    ...(rendered.emailExtraLine ? [rendered.emailExtraLine] : []),
    "",
    `${rendered.actionLabel}: ${site}${emailLinkPath(notificationId)}`,
    "",
    "—",
    ...footer,
  ].join("\n");

  return { subject, body };
}
