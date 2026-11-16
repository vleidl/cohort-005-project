import { describe, it, expect } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import { EmailOutboxStatus, NotificationKind, NotificationSubjectType } from "~/db/schema";
import type { Email, MailTransport } from "~/lib/mailer.server";
import { createNotification } from "./notifications.server";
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
