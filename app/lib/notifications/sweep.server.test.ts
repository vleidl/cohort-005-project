import { describe, it, expect } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import { EmailOutboxStatus, NotificationKind, NotificationSubjectType } from "~/db/schema";
import type { Email, MailTransport } from "~/lib/mailer.server";
import { countAll, createNotification, markRead } from "./notifications.server";
import { getEmailCopy } from "./outbox.server";
import { isAuthorizedSweep, runSweep } from "./sweep.server";

const SECRET = "s3cret-for-cron";

describe("authorising the sweep endpoint", () => {
  it("accepts the bearer secret", () => {
    expect(isAuthorizedSweep(`Bearer ${SECRET}`, SECRET)).toBe(true);
  });

  it("rejects a request without the secret", () => {
    expect(isAuthorizedSweep(null, SECRET)).toBe(false);
    expect(isAuthorizedSweep("Bearer", SECRET)).toBe(false);
  });

  it("rejects the wrong secret", () => {
    expect(isAuthorizedSweep("Bearer guess", SECRET)).toBe(false);
    expect(isAuthorizedSweep(SECRET, SECRET)).toBe(false);
  });

  it("rejects everything when no secret is configured", () => {
    expect(isAuthorizedSweep("Bearer ", undefined)).toBe(false);
    expect(isAuthorizedSweep("Bearer ", "")).toBe(false);
  });
});

describe("running the sweep", () => {
  it("sends the email copies that are due", async () => {
    const db = createTestDb();
    const { user } = seedBaseData(db);
    const now = new Date(2026, 9, 6, 12, 0, 0);
    const notificationId = createNotification(
      db,
      {
        recipientUserId: user.id,
        kind: NotificationKind.NewOpenRefundRequest,
        data: {
          buyerName: "Mia Chen",
          amountPaid: 4900,
          courseTitle: "CSS Grid Mastery",
          purchaseKind: "individual_purchase",
        },
        subject: { type: NotificationSubjectType.RefundRequest, id: 1 },
      },
      now
    );
    const sent: Email[] = [];
    const transport: MailTransport = {
      async send(email) {
        sent.push(email);
        return { messageId: null };
      },
    };

    await runSweep(db, now, transport);

    expect(sent).toHaveLength(1);
    expect(getEmailCopy(db, notificationId)?.status).toBe(EmailOutboxStatus.Sent);
  });
});

describe("clearing read Notifications after 90 days", () => {
  const transport: MailTransport = {
    async send() {
      return { messageId: null };
    },
  };

  function notify(
    db: ReturnType<typeof createTestDb>,
    recipientUserId: number,
    at: Date
  ) {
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
      at
    );
  }

  it("deletes a read Notification created more than 90 days ago, with its email copy", async () => {
    const db = createTestDb();
    const { user } = seedBaseData(db);
    const notificationId = notify(db, user.id, new Date("2026-01-01T12:00:00Z"));
    markRead(db, notificationId, user.id, new Date("2026-01-02T12:00:00Z"));
    expect(getEmailCopy(db, notificationId)).not.toBeNull();

    await runSweep(db, new Date("2026-04-02T12:00:00Z"), transport);

    expect(countAll(db, user.id)).toBe(0);
    expect(getEmailCopy(db, notificationId)).toBeNull();
  });

  it("keeps a read Notification created exactly 90 days ago", async () => {
    const db = createTestDb();
    const { user } = seedBaseData(db);
    const notificationId = notify(db, user.id, new Date("2026-01-01T12:00:00Z"));
    markRead(db, notificationId, user.id, new Date("2026-01-01T13:00:00Z"));

    await runSweep(db, new Date("2026-04-01T12:00:00Z"), transport);

    expect(countAll(db, user.id)).toBe(1);
  });

  it("keeps an unread Notification of any age", async () => {
    const db = createTestDb();
    const { user } = seedBaseData(db);
    notify(db, user.id, new Date("2024-01-01T12:00:00Z"));

    await runSweep(db, new Date("2026-10-06T12:00:00Z"), transport);

    expect(countAll(db, user.id)).toBe(1);
  });

  it("clears an old Notification at the first sweep after it is read", async () => {
    const db = createTestDb();
    const { user } = seedBaseData(db);
    const notificationId = notify(db, user.id, new Date("2026-01-01T12:00:00Z"));
    markRead(db, notificationId, user.id, new Date("2026-06-02T12:00:00Z"));

    await runSweep(db, new Date("2026-06-03T12:00:00Z"), transport);

    expect(countAll(db, user.id)).toBe(0);
  });
});
