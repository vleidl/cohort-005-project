import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

// ─── Transactional email ───
// Postmark delivers every email when POSTMARK_SERVER_TOKEN is set. Without a
// token (local dev, tests) each message is written to .outbox/ as a JSON file
// instead, so it can be read without sending anything.

export type Email = {
  to: string;
  subject: string;
  body: string;
  /** Extra headers, such as List-Unsubscribe. */
  headers?: Record<string, string>;
};

export type SentEmail = {
  /** Postmark's MessageID, when Postmark sent it. */
  messageId: string | null;
};

/**
 * How a send failed, so the caller can decide what to do next.
 *
 * - `transient`: try again later (Postmark 5xx, 429).
 * - `permanent`: trying again won't help (any other 4xx).
 * - `inactive_recipient`: Postmark has marked the address inactive after a
 *   hard bounce or spam complaint. Also permanent.
 *
 * Network errors aren't wrapped: anything thrown that isn't a
 * MailDeliveryError should be treated as transient.
 */
export type MailFailure = "transient" | "permanent" | "inactive_recipient";

export class MailDeliveryError extends Error {
  constructor(
    readonly failure: MailFailure,
    message: string
  ) {
    super(message);
    this.name = "MailDeliveryError";
  }
}

export interface MailTransport {
  send(email: Email): Promise<SentEmail>;
}

const FROM_ADDRESS = "Cadence <hello@cadence.dev>";

// https://postmarkapp.com/developer/api/overview#error-codes
const POSTMARK_INACTIVE_RECIPIENT = 406;

const postmarkResponseSchema = z
  .object({ ErrorCode: z.number(), MessageID: z.string() })
  .partial();

function readPostmarkResponse(body: unknown) {
  const parsed = postmarkResponseSchema.safeParse(body);
  return {
    errorCode: parsed.success ? (parsed.data.ErrorCode ?? null) : null,
    messageId: parsed.success ? (parsed.data.MessageID ?? null) : null,
  };
}

function classifyPostmarkFailure(
  status: number,
  errorCode: number | null
): MailFailure {
  if (errorCode === POSTMARK_INACTIVE_RECIPIENT) return "inactive_recipient";
  if (status >= 500 || status === 429) return "transient";
  return "permanent";
}

export function postmarkTransport(serverToken: string): MailTransport {
  return {
    async send(email) {
      const response = await fetch("https://api.postmarkapp.com/email", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          "X-Postmark-Server-Token": serverToken,
        },
        body: JSON.stringify({
          From: FROM_ADDRESS,
          To: email.to,
          Subject: email.subject,
          TextBody: email.body,
          Headers: Object.entries(email.headers ?? {}).map(([Name, Value]) => ({
            Name,
            Value,
          })),
          MessageStream: "outbound",
        }),
      });

      const body: unknown = await response.json().catch(() => null);
      const { errorCode, messageId } = readPostmarkResponse(body);

      if (!response.ok || (errorCode !== null && errorCode !== 0)) {
        throw new MailDeliveryError(
          classifyPostmarkFailure(response.status, errorCode),
          `Postmark rejected the email to ${email.to}: ${response.status}` +
            (errorCode !== null ? ` (ErrorCode ${errorCode})` : "")
        );
      }

      return { messageId };
    },
  };
}

export function outboxTransport(directory: string): MailTransport {
  return {
    async send(email) {
      mkdirSync(directory, { recursive: true });
      const file = join(directory, `${Date.now()}-${email.to}.json`);
      writeFileSync(
        file,
        JSON.stringify({ from: FROM_ADDRESS, ...email }, null, 2)
      );
      return { messageId: null };
    },
  };
}

export function defaultTransport(): MailTransport {
  const token = process.env.POSTMARK_SERVER_TOKEN;
  return token ? postmarkTransport(token) : outboxTransport(".outbox");
}

export async function sendEmail(
  email: Email,
  transport: MailTransport = defaultTransport()
): Promise<SentEmail> {
  return transport.send(email);
}
