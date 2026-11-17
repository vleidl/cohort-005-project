import { and, asc, eq, lte } from "drizzle-orm";
import {
  emailOutbox,
  EmailOutboxEndReason,
  EmailOutboxStatus,
  notifications,
  users,
  type NotificationKind,
} from "~/db/schema";
import {
  defaultTransport,
  MailDeliveryError,
  type MailFailure,
  type MailTransport,
} from "~/lib/mailer.server";
import { renderEmailCopy } from "./email";
import type { Db, Queryable } from "~/db/types";
import { isEmailWanted } from "./preferences.server";

// ─── Email outbox ───
// Email copies of Notifications go through an outbox, so a mail failure can
// never break the action that caused it. Creating a Notification queues its
// email copy here, in the same transaction. The sender delivers due copies
// later: right after the triggering action commits, and on every sweep.
//
// A failed email never changes its Notification. Every give-up is logged.

export type EmailCopy = typeof emailOutbox.$inferSelect;

/** A person is unreachable while their current email is the one Postmark marked inactive. */
export function isUnreachable(user: {
  email: string;
  emailUnreachableAddress: string | null;
}): boolean {
  return user.emailUnreachableAddress === user.email;
}

// ─── Queueing ───

/**
 * Queues the email copy of a new Notification when one is due: its kind is
 * always emailed or the recipient's switch for it is on (its default unless
 * they changed it), and the recipient is reachable. Call it in the
 * transaction that creates the Notification.
 */
export function queueEmailCopy(
  db: Queryable,
  notificationId: number,
  kind: NotificationKind,
  recipientUserId: number,
  now: Date
): void {
  if (!isEmailWanted(db, recipientUserId, kind)) return;

  const recipient = db
    .select({
      email: users.email,
      emailUnreachableAddress: users.emailUnreachableAddress,
    })
    .from(users)
    .where(eq(users.id, recipientUserId))
    .get();
  if (!recipient || isUnreachable(recipient)) return;

  db.insert(emailOutbox)
    .values({
      notificationId,
      status: EmailOutboxStatus.Pending,
      attempts: 0,
      nextAttemptAt: now.toISOString(),
      createdAt: now.toISOString(),
    })
    .run();
}

/** The email copy of one Notification, if one was queued. */
export function getEmailCopy(
  db: Queryable,
  notificationId: number
): EmailCopy | null {
  return (
    db
      .select()
      .from(emailOutbox)
      .where(eq(emailOutbox.notificationId, notificationId))
      .get() ?? null
  );
}

// ─── Sending ───

const MINUTE = 60_000;

/** Transient failures are retried for about a day after the copy was queued. */
export const RETRY_FOR_MS = 24 * 60 * MINUTE;

/** Waits 1, 2, 4, … minutes between attempts, never more than 2 hours. */
function backoffMs(attempts: number): number {
  return Math.min(MINUTE * 2 ** (attempts - 1), 120 * MINUTE);
}

/**
 * How long a copy is held by the sender that picked it up, so an overlapping
 * drain (after an action, and the sweep) doesn't send it twice.
 */
const CLAIM_MS = 10 * MINUTE;

/** At most this many copies per call; the next drain or sweep takes the rest. */
const BATCH_SIZE = 100;

export type SendSummary = {
  sent: number;
  retrying: number;
  givenUp: number;
  dropped: number;
};

function listDue(db: Db, now: Date) {
  return db
    .select({
      copy: emailOutbox,
      kind: notifications.kind,
      data: notifications.data,
      readAt: notifications.readAt,
      recipientUserId: users.id,
      email: users.email,
      emailUnreachableAddress: users.emailUnreachableAddress,
    })
    .from(emailOutbox)
    .innerJoin(notifications, eq(emailOutbox.notificationId, notifications.id))
    .innerJoin(users, eq(notifications.recipientUserId, users.id))
    .where(
      and(
        eq(emailOutbox.status, EmailOutboxStatus.Pending),
        lte(emailOutbox.nextAttemptAt, now.toISOString())
      )
    )
    .orderBy(asc(emailOutbox.nextAttemptAt), asc(emailOutbox.id))
    .limit(BATCH_SIZE)
    .all();
}

type Due = ReturnType<typeof listDue>[number];

/** Takes a copy for this sender. False if another sender got there first. */
function claim(db: Db, copy: EmailCopy, now: Date): boolean {
  const result = db
    .update(emailOutbox)
    .set({ nextAttemptAt: new Date(now.getTime() + CLAIM_MS).toISOString() })
    .where(
      and(
        eq(emailOutbox.id, copy.id),
        eq(emailOutbox.status, EmailOutboxStatus.Pending),
        eq(emailOutbox.nextAttemptAt, copy.nextAttemptAt)
      )
    )
    .run();
  return result.changes === 1;
}

function drop(db: Db, copy: EmailCopy, reason: EmailOutboxEndReason) {
  db.update(emailOutbox)
    .set({ status: EmailOutboxStatus.Dropped, endReason: reason })
    .where(eq(emailOutbox.id, copy.id))
    .run();
}

function giveUp(
  db: Db,
  due: Due,
  attempts: number,
  reason: EmailOutboxEndReason,
  error: string
) {
  db.update(emailOutbox)
    .set({
      status: EmailOutboxStatus.GivenUp,
      endReason: reason,
      attempts,
      lastError: error,
    })
    .where(eq(emailOutbox.id, due.copy.id))
    .run();
  console.error(
    `[email outbox] Gave up on the email copy of Notification ${due.copy.notificationId} ` +
      `(${due.kind}) to ${due.email} after ${attempts} attempt(s): ${reason}. Last error: ${error}`
  );
}

function failureOf(error: unknown): { failure: MailFailure; message: string } {
  if (error instanceof MailDeliveryError) {
    return { failure: error.failure, message: error.message };
  }
  // Anything else is a network error or similar: worth trying again.
  return {
    failure: "transient",
    message: error instanceof Error ? error.message : String(error),
  };
}

async function sendOne(
  db: Db,
  due: Due,
  now: Date,
  transport: MailTransport
): Promise<keyof SendSummary | null> {
  const { copy } = due;

  if (due.readAt !== null) {
    drop(db, copy, EmailOutboxEndReason.Read);
    return "dropped";
  }
  // Always-emailed kinds are always wanted, so they are never dropped here.
  if (!isEmailWanted(db, due.recipientUserId, due.kind)) {
    drop(db, copy, EmailOutboxEndReason.SwitchedOff);
    return "dropped";
  }
  if (isUnreachable(due)) {
    drop(db, copy, EmailOutboxEndReason.Unreachable);
    return "dropped";
  }

  if (!claim(db, copy, now)) return null;

  const attempts = copy.attempts + 1;
  const content = renderEmailCopy(
    due.kind,
    due.data,
    copy.notificationId,
    due.recipientUserId
  );

  try {
    const { messageId } = await transport.send({ to: due.email, ...content });
    db.update(emailOutbox)
      .set({
        status: EmailOutboxStatus.Sent,
        attempts,
        sentAt: now.toISOString(),
        postmarkMessageId: messageId,
      })
      .where(eq(emailOutbox.id, copy.id))
      .run();
    return "sent";
  } catch (error) {
    const { failure, message } = failureOf(error);

    if (failure === "inactive_recipient") {
      db.update(users)
        .set({
          emailUnreachableAddress: due.email,
          emailUnreachableAt: now.toISOString(),
        })
        .where(eq(users.id, due.recipientUserId))
        .run();
    }

    if (failure !== "transient") {
      giveUp(db, due, attempts, EmailOutboxEndReason.PermanentFailure, message);
      return "givenUp";
    }

    const nextAttemptAt = now.getTime() + backoffMs(attempts);
    const retryUntil = new Date(copy.createdAt).getTime() + RETRY_FOR_MS;
    if (nextAttemptAt > retryUntil) {
      giveUp(db, due, attempts, EmailOutboxEndReason.RetriesExhausted, message);
      return "givenUp";
    }

    db.update(emailOutbox)
      .set({
        attempts,
        lastError: message,
        nextAttemptAt: new Date(nextAttemptAt).toISOString(),
      })
      .where(eq(emailOutbox.id, copy.id))
      .run();
    return "retrying";
  }
}

/**
 * Sends the email copies that are due at `now` and records each outcome.
 * Before each attempt it drops a copy whose Notification is already read,
 * whose kind the recipient has switched off since, or whose recipient has
 * become unreachable. Transient failures are retried with
 * backoff for about a day; other failures are given up at once.
 */
export async function sendDueEmails(
  db: Db,
  now: Date,
  transport: MailTransport
): Promise<SendSummary> {
  const summary: SendSummary = { sent: 0, retrying: 0, givenUp: 0, dropped: 0 };

  for (const due of listDue(db, now)) {
    const outcome = await sendOne(db, due, now, transport);
    if (outcome) summary[outcome] += 1;
  }

  return summary;
}

/**
 * Drains the outbox without making the caller wait or fail. The root
 * middleware calls it, without awaiting, after every action
 * (./drain-after-action.server.ts).
 * Errors are logged, never raised; the sweep picks up whatever is left.
 */
export async function drainOutboxInBackground(
  db: Db,
  now: Date = new Date(),
  transport: MailTransport = defaultTransport()
): Promise<void> {
  try {
    await sendDueEmails(db, now, transport);
  } catch (error) {
    console.error("[email outbox] Draining the outbox failed:", error);
  }
}
