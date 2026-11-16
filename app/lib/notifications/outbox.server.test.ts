import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  EmailOutboxEndReason,
  EmailOutboxStatus,
  NotificationKind,
  NotificationSubjectType,
  UserRole,
} from "~/db/schema";
import {
  MailDeliveryError,
  type Email,
  type MailFailure,
  type MailTransport,
} from "~/lib/mailer.server";
import {
  countUnread,
  createNotification,
  markRead,
} from "./notifications.server";
import { setTopic } from "./preferences.server";
import {
  drainOutboxInBackground,
  getEmailCopy,
  sendDueEmails,
} from "./outbox.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let platformAdmin: typeof schema.users.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  platformAdmin = db
    .insert(schema.users)
    .values({ name: "Pat Admin", email: "pat@example.com", role: UserRole.Admin })
    .returning()
    .get();
});

function notifyOfRefundRequest(recipientUserId: number, when = NOW) {
  return createNotification(
    db,
    {
      recipientUserId,
      kind: NotificationKind.NewOpenRefundRequest,
      data: {
        buyerName: "Mia Chen",
        amountPaid: 4900,
        courseTitle: "CSS Grid Mastery",
        purchaseKind: "individual_purchase",
      },
      subject: { type: NotificationSubjectType.RefundRequest, id: 1 },
    },
    when
  );
}

function markUnreachable(userId: number, address: string) {
  db.update(schema.users)
    .set({ emailUnreachableAddress: address, emailUnreachableAt: NOW.toISOString() })
    .where(eq(schema.users.id, userId))
    .run();
}

function notifyOfRefundApproval(recipientUserId: number) {
  return createNotification(
    db,
    {
      recipientUserId,
      kind: NotificationKind.RefundRequestApproved,
      data: {
        purchaseKind: "individual_purchase",
        courseTitle: "CSS Grid Mastery",
        courseSlug: "css-grid",
        amountRefunded: 4900,
      },
      subject: { type: NotificationSubjectType.RefundRequest, id: 1 },
    },
    NOW
  );
}

function notifyOfFirstVideo(recipientUserId: number) {
  return createNotification(
    db,
    {
      recipientUserId,
      kind: NotificationKind.FirstLessonVideo,
      data: {
        lessonId: 1,
        lessonTitle: "Grid areas",
        courseSlug: "css-grid",
        courseTitle: "CSS Grid Mastery",
      },
      subject: { type: NotificationSubjectType.Lesson, id: 1 },
    },
    NOW
  );
}

describe("queueing an email copy", () => {
  it("queues one for a kind that is emailed by default, due straight away", () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);

    expect(getEmailCopy(db, notificationId)).toMatchObject({
      status: EmailOutboxStatus.Pending,
      attempts: 0,
      nextAttemptAt: NOW.toISOString(),
    });
  });

  it("queues none for a person whose address is unreachable", () => {
    markUnreachable(platformAdmin.id, "pat@example.com");

    const notificationId = notifyOfRefundRequest(platformAdmin.id);

    expect(getEmailCopy(db, notificationId)).toBeNull();
  });

  it("queues none for a kind the person has switched off, but still creates the Notification", () => {
    setTopic(db, platformAdmin.id, NotificationKind.NewOpenRefundRequest, false);

    const notificationId = notifyOfRefundRequest(platformAdmin.id);

    expect(getEmailCopy(db, notificationId)).toBeNull();
    expect(countUnread(db, platformAdmin.id)).toBe(1);
  });

  it("queues none for an informational kind by default", () => {
    expect(getEmailCopy(db, notifyOfFirstVideo(base.user.id))).toBeNull();
  });

  it("queues one for an informational kind the person has switched on", () => {
    setTopic(db, base.user.id, NotificationKind.FirstLessonVideo, true);

    expect(getEmailCopy(db, notifyOfFirstVideo(base.user.id))?.status).toBe(
      EmailOutboxStatus.Pending
    );
  });

  it("always queues one for a refund decision", () => {
    expect(
      getEmailCopy(db, notifyOfRefundApproval(base.user.id))?.status
    ).toBe(EmailOutboxStatus.Pending);
  });

  it("queues one again once the person changes their address", () => {
    markUnreachable(platformAdmin.id, "pat@example.com");
    db.update(schema.users)
      .set({ email: "pat@new.example.com" })
      .where(eq(schema.users.id, platformAdmin.id))
      .run();

    const notificationId = notifyOfRefundRequest(platformAdmin.id);

    expect(getEmailCopy(db, notificationId)?.status).toBe(
      EmailOutboxStatus.Pending
    );
  });
});

// ─── Sending ───

type Outcome = "ok" | MailFailure | "network";

/** A mail transport that records what it was handed and answers as scripted. */
function fakeTransport(...outcomes: Outcome[]) {
  const sent: Email[] = [];
  const transport: MailTransport = {
    async send(email) {
      sent.push(email);
      const outcome = outcomes.length > 1 ? outcomes.shift() : outcomes[0];
      if (outcome === "network") throw new TypeError("fetch failed");
      if (outcome && outcome !== "ok") {
        throw new MailDeliveryError(outcome, `Postmark said no (${outcome})`);
      }
      return { messageId: `pm-${sent.length}` };
    },
  };
  return { transport, sent };
}

function hoursAfter(hours: number) {
  return new Date(NOW.getTime() + hours * 3_600_000);
}

/** Runs the sender the way the sweep would: at each due time, until nothing is left to try. */
async function sendUntilSettled(transport: MailTransport, notificationId: number) {
  const triedAt: Date[] = [];
  for (let i = 0; i < 1000; i++) {
    const copy = getEmailCopy(db, notificationId);
    if (!copy || copy.status !== EmailOutboxStatus.Pending) {
      return { copy, triedAt };
    }
    const due = new Date(copy.nextAttemptAt);
    triedAt.push(due);
    await sendDueEmails(db, due, transport);
  }
  throw new Error("The email copy never settled");
}

describe("sending email copies", () => {
  it("sends a due copy to the recipient's current address and records it as sent", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    const { transport, sent } = fakeTransport("ok");

    await sendDueEmails(db, NOW, transport);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: "pat@example.com",
      subject:
        "Mia Chen asked for a $49.00 refund for CSS Grid Mastery (Individual Purchase)",
    });
    expect(sent[0].body).toContain(
      `Decide: http://localhost:5173/notifications/${notificationId}/open`
    );
    expect(getEmailCopy(db, notificationId)).toMatchObject({
      status: EmailOutboxStatus.Sent,
      attempts: 1,
      sentAt: NOW.toISOString(),
      postmarkMessageId: "pm-1",
    });
  });

  it("hands the transport a one-click off-link for the recipient, in the footer and headers", async () => {
    notifyOfRefundRequest(platformAdmin.id);
    const { transport, sent } = fakeTransport("ok");

    await sendDueEmails(db, NOW, transport);

    const offLink = sent[0].body.match(
      /Stop emailing me about new refund requests: (\S+)/
    )?.[1];
    expect(offLink).toContain(
      `/email-off?user=${platformAdmin.id}&topic=new_open_refund_request&sig=`
    );
    expect(sent[0].headers?.["List-Unsubscribe"]).toBe(`<${offLink}>`);
  });

  it("reads the address at send time", async () => {
    notifyOfRefundRequest(platformAdmin.id);
    db.update(schema.users)
      .set({ email: "pat@new.example.com" })
      .where(eq(schema.users.id, platformAdmin.id))
      .run();
    const { transport, sent } = fakeTransport("ok");

    await sendDueEmails(db, NOW, transport);

    expect(sent.map((email) => email.to)).toEqual(["pat@new.example.com"]);
  });

  it("sends each copy only once", async () => {
    notifyOfRefundRequest(platformAdmin.id);
    const { transport, sent } = fakeTransport("ok");

    await sendDueEmails(db, NOW, transport);
    await sendDueEmails(db, hoursAfter(1), transport);

    expect(sent).toHaveLength(1);
  });

  it("drops the copy, unsent, when the Notification was already read", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    markRead(db, notificationId, platformAdmin.id, NOW);
    const { transport, sent } = fakeTransport("ok");

    await sendDueEmails(db, NOW, transport);

    expect(sent).toEqual([]);
    expect(getEmailCopy(db, notificationId)).toMatchObject({
      status: EmailOutboxStatus.Dropped,
      endReason: EmailOutboxEndReason.Read,
    });
  });

  it("drops the copy when the address became unreachable after it was queued", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    markUnreachable(platformAdmin.id, "pat@example.com");
    const { transport, sent } = fakeTransport("ok");

    await sendDueEmails(db, NOW, transport);

    expect(sent).toEqual([]);
    expect(getEmailCopy(db, notificationId)).toMatchObject({
      status: EmailOutboxStatus.Dropped,
      endReason: EmailOutboxEndReason.Unreachable,
    });
  });

  it("drops the copy when its kind was switched off after it was queued", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    setTopic(db, platformAdmin.id, NotificationKind.NewOpenRefundRequest, false);
    const { transport, sent } = fakeTransport("ok");

    await sendDueEmails(db, NOW, transport);

    expect(sent).toEqual([]);
    expect(getEmailCopy(db, notificationId)).toMatchObject({
      status: EmailOutboxStatus.Dropped,
      endReason: EmailOutboxEndReason.SwitchedOff,
    });
    expect(countUnread(db, platformAdmin.id)).toBe(1);
  });

  it("sends a refund decision whatever the person's switches", async () => {
    const notificationId = notifyOfRefundApproval(base.user.id);
    setTopic(db, base.user.id, NotificationKind.CommentReply, false);
    const { transport, sent } = fakeTransport("ok");

    await sendDueEmails(db, NOW, transport);

    expect(sent).toHaveLength(1);
    expect(getEmailCopy(db, notificationId)?.status).toBe(
      EmailOutboxStatus.Sent
    );
  });

  it("retries a transient failure later, backing off", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    const { transport, sent } = fakeTransport("transient", "network", "ok");

    await sendDueEmails(db, NOW, transport);
    const afterFirst = getEmailCopy(db, notificationId);
    expect(afterFirst).toMatchObject({
      status: EmailOutboxStatus.Pending,
      attempts: 1,
      lastError: "Postmark said no (transient)",
    });

    // Not due again yet.
    await sendDueEmails(db, NOW, transport);
    expect(sent).toHaveLength(1);

    const firstRetryAt = new Date(afterFirst?.nextAttemptAt ?? "");
    await sendDueEmails(db, firstRetryAt, transport);
    const afterSecond = getEmailCopy(db, notificationId);
    expect(afterSecond).toMatchObject({ status: EmailOutboxStatus.Pending, attempts: 2 });

    const secondRetryAt = new Date(afterSecond?.nextAttemptAt ?? "");
    expect(secondRetryAt.getTime() - firstRetryAt.getTime()).toBeGreaterThan(
      firstRetryAt.getTime() - NOW.getTime()
    );

    await sendDueEmails(db, secondRetryAt, transport);
    expect(sent).toHaveLength(3);
    expect(getEmailCopy(db, notificationId)).toMatchObject({
      status: EmailOutboxStatus.Sent,
      attempts: 3,
    });
  });

  it("gives up on transient failures after about 24 hours, leaving the Notification alone", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    const { transport, sent } = fakeTransport("transient");

    const { copy, triedAt } = await sendUntilSettled(transport, notificationId);

    expect(copy).toMatchObject({
      status: EmailOutboxStatus.GivenUp,
      endReason: EmailOutboxEndReason.RetriesExhausted,
    });
    expect(sent).toHaveLength(triedAt.length);
    expect(sent.length).toBeGreaterThan(5);
    const lastTry = triedAt[triedAt.length - 1];
    expect(lastTry.getTime()).toBeGreaterThan(hoursAfter(20).getTime());
    expect(lastTry.getTime()).toBeLessThanOrEqual(hoursAfter(24).getTime());
    expect(countUnread(db, platformAdmin.id)).toBe(1);
  });

  it("gives up at once on a permanent failure", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    const { transport, sent } = fakeTransport("permanent");

    await sendDueEmails(db, NOW, transport);
    await sendDueEmails(db, hoursAfter(1), transport);

    expect(sent).toHaveLength(1);
    expect(getEmailCopy(db, notificationId)).toMatchObject({
      status: EmailOutboxStatus.GivenUp,
      endReason: EmailOutboxEndReason.PermanentFailure,
      attempts: 1,
    });
  });

  it("records an inactive recipient's address as unreachable, so nothing more is queued", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    const { transport } = fakeTransport("inactive_recipient");

    await sendDueEmails(db, NOW, transport);

    expect(getEmailCopy(db, notificationId)).toMatchObject({
      status: EmailOutboxStatus.GivenUp,
      endReason: EmailOutboxEndReason.PermanentFailure,
    });
    const next = notifyOfRefundRequest(platformAdmin.id, hoursAfter(1));
    expect(getEmailCopy(db, next)).toBeNull();
  });
});

describe("draining the outbox after an action", () => {
  it("never rejects, even when the transport throws", async () => {
    const notificationId = notifyOfRefundRequest(platformAdmin.id);
    const transport: MailTransport = {
      async send() {
        throw new Error("Postmark is down");
      },
    };

    await expect(
      drainOutboxInBackground(db, NOW, transport)
    ).resolves.toBeUndefined();
    expect(getEmailCopy(db, notificationId)?.status).toBe(
      EmailOutboxStatus.Pending
    );
  });
});
