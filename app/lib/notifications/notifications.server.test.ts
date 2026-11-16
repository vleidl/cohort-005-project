import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { NotificationKind, NotificationSubjectType, UserRole } from "~/db/schema";
import {
  countAll,
  countUnread,
  createNotification,
  listNotifications,
  listUnread,
  markAllRead,
  markRead,
  markReadBySubject,
} from "./notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

function minutesAfter(minutes: number) {
  return new Date(NOW.getTime() + minutes * 60_000);
}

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

function notifyOfRefundRequest(
  recipientUserId: number,
  refundRequestId: number,
  when = NOW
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
      subject: {
        type: NotificationSubjectType.RefundRequest,
        id: refundRequestId,
      },
    },
    when
  );
}

describe("creating a Notification", () => {
  it("counts as unread for its recipient only", () => {
    notifyOfRefundRequest(platformAdmin.id, 1);
    notifyOfRefundRequest(platformAdmin.id, 2);

    expect(countUnread(db, platformAdmin.id)).toBe(2);
    expect(countUnread(db, base.user.id)).toBe(0);
  });
});

describe("listing unread Notifications", () => {
  it("lists a recipient's unread Notifications newest first, as Plain report text", () => {
    notifyOfRefundRequest(platformAdmin.id, 1, minutesAfter(0));
    notifyOfRefundRequest(platformAdmin.id, 2, minutesAfter(5));
    notifyOfRefundRequest(base.user.id, 3, minutesAfter(10));

    const listed = listUnread(db, platformAdmin.id);

    expect(listed.map((n) => n.createdAt)).toEqual([
      minutesAfter(5).toISOString(),
      minutesAfter(0).toISOString(),
    ]);
    expect(listed[0]).toMatchObject({
      important: true,
      nudge: false,
      readAt: null,
      text: [
        { text: "Mia Chen", bold: true },
        { text: " asked for a $49.00 refund for " },
        { text: "CSS Grid Mastery", bold: true },
        { text: " (Individual Purchase)" },
      ],
      actionLabel: "Decide",
      link: "/admin/refunds?status=open",
    });
  });
});

/**
 * An informational Notification. Inserted directly because no informational
 * kind can be created through the module yet; it is setup, not the behaviour
 * under test.
 */
function notifyOfSeatClaimed(recipientUserId: number, when = NOW) {
  return db
    .insert(schema.notifications)
    .values({
      kind: NotificationKind.SeatClaimed,
      recipientUserId,
      data: {},
      subjectType: NotificationSubjectType.Purchase,
      subjectId: 1,
      createdAt: when.toISOString(),
    })
    .returning({ id: schema.notifications.id })
    .get().id;
}

describe("listing a person's Notifications", () => {
  it("lists read and unread Notifications of that person only, newest first", () => {
    const older = notifyOfRefundRequest(platformAdmin.id, 1, minutesAfter(0));
    const informational = notifyOfSeatClaimed(platformAdmin.id, minutesAfter(5));
    const newer = notifyOfRefundRequest(platformAdmin.id, 2, minutesAfter(10));
    notifyOfRefundRequest(base.user.id, 3, minutesAfter(15));
    markRead(db, older, platformAdmin.id, minutesAfter(20));

    const listed = listNotifications(db, platformAdmin.id, "all");

    expect(listed.map((n) => n.id)).toEqual([newer, informational, older]);
    expect(listed.map((n) => n.readAt)).toEqual([
      null,
      null,
      minutesAfter(20).toISOString(),
    ]);
  });

  it("lists only Important Notifications when asked for those", () => {
    const older = notifyOfRefundRequest(platformAdmin.id, 1, minutesAfter(0));
    notifyOfSeatClaimed(platformAdmin.id, minutesAfter(5));
    const newer = notifyOfRefundRequest(platformAdmin.id, 2, minutesAfter(10));
    markRead(db, older, platformAdmin.id, minutesAfter(20));

    const listed = listNotifications(db, platformAdmin.id, "important");

    expect(listed.map((n) => n.id)).toEqual([newer, older]);
  });

  it("does not mark anything read", () => {
    notifyOfRefundRequest(platformAdmin.id, 1);

    listNotifications(db, platformAdmin.id, "all");

    expect(countUnread(db, platformAdmin.id)).toBe(1);
  });
});

describe("counting a person's Notifications", () => {
  it("counts read and unread Notifications of that person only", () => {
    const read = notifyOfRefundRequest(platformAdmin.id, 1);
    notifyOfSeatClaimed(platformAdmin.id);
    notifyOfRefundRequest(base.user.id, 2);
    markRead(db, read, platformAdmin.id, minutesAfter(1));

    expect(countAll(db, platformAdmin.id)).toBe(2);
  });
});

describe("marking one Notification read", () => {
  it("takes it out of the recipient's unread list and count", () => {
    const first = notifyOfRefundRequest(platformAdmin.id, 1);
    const second = notifyOfRefundRequest(platformAdmin.id, 2);

    const marked = markRead(db, first, platformAdmin.id, minutesAfter(1));

    expect(marked).toEqual({ ok: true, link: "/admin/refunds?status=open" });
    expect(listUnread(db, platformAdmin.id).map((n) => n.id)).toEqual([
      second,
    ]);
    expect(countUnread(db, platformAdmin.id)).toBe(1);
  });

  it("can only be done by its recipient", () => {
    const theirs = notifyOfRefundRequest(platformAdmin.id, 1);

    const marked = markRead(db, theirs, base.user.id, minutesAfter(1));

    expect(marked).toEqual({ ok: false });
    expect(countUnread(db, platformAdmin.id)).toBe(1);
  });

  it("still leads to its link when it was already read", () => {
    const notification = notifyOfRefundRequest(platformAdmin.id, 1);
    markRead(db, notification, platformAdmin.id, minutesAfter(1));

    expect(
      markRead(db, notification, platformAdmin.id, minutesAfter(2))
    ).toEqual({ ok: true, link: "/admin/refunds?status=open" });
  });
});

describe("marking all Notifications read", () => {
  it("clears every unread Notification of that person and nobody else's", () => {
    notifyOfRefundRequest(platformAdmin.id, 1);
    notifyOfRefundRequest(platformAdmin.id, 2);
    notifyOfRefundRequest(base.user.id, 3);

    markAllRead(db, platformAdmin.id, minutesAfter(1));

    expect(countUnread(db, platformAdmin.id)).toBe(0);
    expect(listUnread(db, platformAdmin.id)).toEqual([]);
    expect(countUnread(db, base.user.id)).toBe(1);
  });
});

describe("marking Notifications read by subject", () => {
  it("clears every recipient's copy about that subject, and nothing else", () => {
    const secondAdmin = db
      .insert(schema.users)
      .values({ name: "Sam Admin", email: "sam@example.com", role: UserRole.Admin })
      .returning()
      .get();
    notifyOfRefundRequest(platformAdmin.id, 1);
    notifyOfRefundRequest(secondAdmin.id, 1);
    const other = notifyOfRefundRequest(platformAdmin.id, 2);

    markReadBySubject(
      db,
      [NotificationKind.NewOpenRefundRequest],
      { type: NotificationSubjectType.RefundRequest, id: 1 },
      minutesAfter(1)
    );

    expect(listUnread(db, platformAdmin.id).map((n) => n.id)).toEqual([other]);
    expect(countUnread(db, secondAdmin.id)).toBe(0);
  });

  it("leaves other kinds about the same subject unread", () => {
    notifyOfRefundRequest(platformAdmin.id, 1);

    markReadBySubject(
      db,
      [NotificationKind.RefundRequestApproved],
      { type: NotificationSubjectType.RefundRequest, id: 1 },
      minutesAfter(1)
    );

    expect(countUnread(db, platformAdmin.id)).toBe(1);
  });
});
