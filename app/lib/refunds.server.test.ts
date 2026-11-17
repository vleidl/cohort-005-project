import { describe, it, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import {
  LessonProgressStatus,
  NotificationKind,
  RefundStatus,
  UserRole,
} from "~/db/schema";
import type { Email, MailTransport } from "~/lib/mailer.server";
import {
  drainOutboxInBackground,
  getEmailCopy,
  sendDueEmails,
} from "~/lib/notifications/outbox.server";
import {
  approveRefundRequest,
  checkRefundRequest,
  declineRefundRequest,
  getRefundOffer,
  getSeatAvailability,
  listRefundRequestsForBuyer,
  listRefundRequestsForReview,
  listTeamLicences,
  raiseRefundRequest,
} from "./refunds.server";
import { countUnread, listUnread } from "~/lib/notifications/notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

function daysBefore(days: number) {
  const when = new Date(NOW);
  when.setDate(when.getDate() - days);
  return when.toISOString();
}

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let platformAdmin: typeof schema.users.$inferSelect;
let lessonIds: number[];

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);

  platformAdmin = db
    .insert(schema.users)
    .values({ name: "Pat Admin", email: "pat@example.com", role: UserRole.Admin })
    .returning()
    .get();

  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();

  lessonIds = [1, 2, 3, 4].map(
    (position) =>
      db
        .insert(schema.lessons)
        .values({ moduleId: module.id, title: `Lesson ${position}`, position })
        .returning()
        .get().id
  );
});

function addLearner(name: string) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: UserRole.Student,
    })
    .returning()
    .get();
}

function buyForSelf(userId: number, daysAgo = 3, amountPaid = 7900) {
  const purchase = db
    .insert(schema.purchases)
    .values({
      userId,
      courseId: base.course.id,
      amountPaid,
      createdAt: daysBefore(daysAgo),
    })
    .returning()
    .get();
  db.insert(schema.enrollments)
    .values({ userId, courseId: base.course.id })
    .run();
  return purchase;
}

function buySeats(userId: number, seats: number, daysAgo = 3) {
  const team = db.insert(schema.teams).values({}).returning().get();
  const purchase = db
    .insert(schema.purchases)
    .values({
      userId,
      courseId: base.course.id,
      amountPaid: 7900 * seats,
      createdAt: daysBefore(daysAgo),
    })
    .returning()
    .get();
  const seatRows = Array.from({ length: seats }, (_, i) =>
    db
      .insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        code: `SEAT-${purchase.id}-${i}`,
        purchaseId: purchase.id,
      })
      .returning()
      .get()
  );
  return { purchase, seats: seatRows };
}

function claimSeat(seatId: number, userId: number) {
  db.update(schema.coupons)
    .set({ redeemedByUserId: userId, redeemedAt: daysBefore(1) })
    .where(eq(schema.coupons.id, seatId))
    .run();
  db.insert(schema.enrollments)
    .values({ userId, courseId: base.course.id })
    .run();
}

function isEnrolled(userId: number) {
  return !!db
    .select()
    .from(schema.enrollments)
    .where(
      and(
        eq(schema.enrollments.userId, userId),
        eq(schema.enrollments.courseId, base.course.id)
      )
    )
    .get();
}

function raise(purchaseId: number, buyerId: number) {
  const result = raiseRefundRequest(
    db,
    purchaseId,
    buyerId,
    "It was not what I expected.",
    NOW
  );
  if (!result.ok) throw new Error(result.error);
  return result.refundRequestId;
}

function getSeat(seatId: number) {
  const seat = db
    .select()
    .from(schema.coupons)
    .where(eq(schema.coupons.id, seatId))
    .get();
  if (!seat) throw new Error("Seat not found");
  return seat;
}

describe("raising a Refund Request", () => {
  it("lets the buyer raise one on an Individual Purchase inside the window", () => {
    const purchase = buyForSelf(base.user.id);

    const result = raiseRefundRequest(db, purchase.id, base.user.id, "Nope.", NOW);

    expect(result).toMatchObject({ ok: true, kind: "individual_purchase" });
  });

  it("refuses anyone but the buyer", () => {
    const purchase = buyForSelf(base.user.id);
    const someoneElse = addLearner("Ben");

    expect(checkRefundRequest(db, purchase.id, someoneElse.id, NOW)).toMatchObject(
      { ok: false, status: 404 }
    );
  });

  it("allows only one Open Refund Request per Purchase", () => {
    const purchase = buyForSelf(base.user.id);
    raise(purchase.id, base.user.id);

    expect(checkRefundRequest(db, purchase.id, base.user.id, NOW)).toMatchObject(
      { ok: false, status: 409 }
    );
  });

  it("keeps the fourteenth day open and closes the fifteenth", () => {
    const onDay14 = buyForSelf(base.user.id, 14);
    const onDay15 = buyForSelf(addLearner("Ben").id, 15);

    expect(checkRefundRequest(db, onDay14.id, onDay14.userId, NOW).ok).toBe(true);
    expect(
      checkRefundRequest(db, onDay15.id, onDay15.userId, NOW)
    ).toMatchObject({ ok: false, error: "The 14-day window has closed." });
  });

  it("refuses a buyer who has completed half the lessons", () => {
    const purchase = buyForSelf(base.user.id);
    db.insert(schema.lessonProgress)
      .values(
        lessonIds.slice(0, 2).map((lessonId) => ({
          userId: base.user.id,
          lessonId,
          status: LessonProgressStatus.Completed,
        }))
      )
      .run();

    expect(checkRefundRequest(db, purchase.id, base.user.id, NOW)).toMatchObject(
      { ok: false, status: 403 }
    );
  });

  it("refuses a buyer who has watched two hours", () => {
    const purchase = buyForSelf(base.user.id);
    db.insert(schema.videoWatchEvents)
      .values([
        { userId: base.user.id, lessonId: lessonIds[0], eventType: "progress", positionSeconds: 3600 },
        { userId: base.user.id, lessonId: lessonIds[1], eventType: "progress", positionSeconds: 3600 },
      ])
      .run();

    expect(checkRefundRequest(db, purchase.id, base.user.id, NOW)).toMatchObject(
      { ok: false, status: 403 }
    );
  });

  it("refuses a Team Licence with a Claimed Seat", () => {
    const teamAdmin = addLearner("Priya");
    const { purchase, seats } = buySeats(teamAdmin.id, 3);
    claimSeat(seats[0].id, addLearner("Ben").id);

    expect(checkRefundRequest(db, purchase.id, teamAdmin.id, NOW)).toMatchObject({
      ok: false,
      status: 403,
    });
  });
});

describe("the refund offer on the course page", () => {
  it("offers the newest Individual Purchase, not a newer Team Licence", () => {
    const individual = buyForSelf(base.user.id, 3);
    buySeats(base.user.id, 5, 1);

    expect(getRefundOffer(db, base.user.id, base.course.id, NOW)).toMatchObject({
      purchaseId: individual.id,
      amount: 7900,
    });
  });

  it("offers nothing once the purchase has been refunded", () => {
    const purchase = buyForSelf(base.user.id);
    const id = raise(purchase.id, base.user.id);
    approveRefundRequest(db, id, platformAdmin.id, null, NOW);

    expect(getRefundOffer(db, base.user.id, base.course.id, NOW)).toBeNull();
  });
});

describe("approving a Refund Request", () => {
  it("removes the buyer's Enrollment but keeps their progress", () => {
    const purchase = buyForSelf(base.user.id);
    db.insert(schema.lessonProgress)
      .values({
        userId: base.user.id,
        lessonId: lessonIds[0],
        status: LessonProgressStatus.Completed,
      })
      .run();
    const id = raise(purchase.id, base.user.id);

    const result = approveRefundRequest(db, id, platformAdmin.id, null, NOW);

    expect(result.ok).toBe(true);
    expect(isEnrolled(base.user.id)).toBe(false);
    expect(
      db
        .select()
        .from(schema.lessonProgress)
        .where(eq(schema.lessonProgress.userId, base.user.id))
        .all()
    ).toHaveLength(1);

    const refundRequest = db
      .select()
      .from(schema.refunds)
      .where(eq(schema.refunds.id, id))
      .get();
    expect(refundRequest).toMatchObject({
      status: RefundStatus.Approved,
      amountRefunded: 7900,
      resolvedByUserId: platformAdmin.id,
    });
  });

  it("keeps the buyer's Enrollment if they also hold a Claimed Seat for the course", () => {
    const priya = addLearner("Priya");
    const { seats } = buySeats(priya.id, 2);
    // Liam claims a Seat first, so his Enrollment came from it.
    claimSeat(seats[0].id, base.user.id);
    const purchase = db
      .insert(schema.purchases)
      .values({
        userId: base.user.id,
        courseId: base.course.id,
        amountPaid: 7900,
        createdAt: daysBefore(2),
      })
      .returning()
      .get();
    const id = raise(purchase.id, base.user.id);

    approveRefundRequest(db, id, platformAdmin.id, null, NOW);

    expect(isEnrolled(base.user.id)).toBe(true);
  });

  it("makes a Team Licence's Unclaimed Seats unclaimable", () => {
    const priya = addLearner("Priya");
    const { purchase, seats } = buySeats(priya.id, 2);
    const id = raise(purchase.id, priya.id);

    const result = approveRefundRequest(db, id, platformAdmin.id, null, NOW);

    expect(result.ok).toBe(true);
    for (const seat of seats) {
      expect(getSeatAvailability(db, getSeat(seat.id))).toBe("refunded");
    }
  });

  it("refuses a Team Licence whose Seat was claimed after the request", () => {
    const priya = addLearner("Priya");
    const { purchase, seats } = buySeats(priya.id, 2);
    const id = raise(purchase.id, priya.id);
    // Seats are on hold while Open, but older data can still hold a claim.
    claimSeat(seats[0].id, addLearner("Ben").id);

    expect(approveRefundRequest(db, id, platformAdmin.id, null, NOW)).toMatchObject({
      ok: false,
      status: 409,
    });
    expect(getSeatAvailability(db, getSeat(seats[1].id))).toBe("on_hold");
  });

  it("lets the first decision win", () => {
    const purchase = buyForSelf(base.user.id);
    const id = raise(purchase.id, base.user.id);
    approveRefundRequest(db, id, platformAdmin.id, null, NOW);

    expect(
      declineRefundRequest(db, id, platformAdmin.id, "Too late.", NOW)
    ).toMatchObject({
      ok: false,
      status: 409,
      error: "This refund request was already approved.",
    });
  });
});

describe("declining a Refund Request", () => {
  it("needs a note", () => {
    const purchase = buyForSelf(base.user.id);
    const id = raise(purchase.id, base.user.id);

    expect(declineRefundRequest(db, id, platformAdmin.id, "  ", NOW)).toMatchObject({
      ok: false,
      status: 400,
    });
  });

  it("keeps the buyer's Enrollment and lets them raise a new Refund Request", () => {
    const purchase = buyForSelf(base.user.id);
    const id = raise(purchase.id, base.user.id);

    const result = declineRefundRequest(
      db,
      id,
      platformAdmin.id,
      "You finished the course.",
      NOW
    );

    expect(result.ok).toBe(true);
    expect(isEnrolled(base.user.id)).toBe(true);
    expect(checkRefundRequest(db, purchase.id, base.user.id, NOW).ok).toBe(true);
  });

  it("frees a Team Licence's Seats again", () => {
    const priya = addLearner("Priya");
    const { purchase, seats } = buySeats(priya.id, 1);
    const id = raise(purchase.id, priya.id);
    expect(getSeatAvailability(db, getSeat(seats[0].id))).toBe("on_hold");

    declineRefundRequest(db, id, platformAdmin.id, "Seats are in use.", NOW);

    expect(getSeatAvailability(db, getSeat(seats[0].id))).toBe("available");
  });
});

describe("listing Refund Requests", () => {
  it("shows a Platform Admin live figures and the rules a request breaks", () => {
    const purchase = buyForSelf(base.user.id);
    const id = raise(purchase.id, base.user.id);
    // Since raising the request, the buyer has finished half the course.
    db.insert(schema.lessonProgress)
      .values(
        lessonIds.slice(0, 2).map((lessonId) => ({
          userId: base.user.id,
          lessonId,
          status: LessonProgressStatus.Completed,
        }))
      )
      .run();

    const [row] = listRefundRequestsForReview(db, RefundStatus.Open, NOW);

    expect(row).toMatchObject({
      id,
      buyerName: "Test User",
      daysSincePurchase: 3,
      figures: {
        kind: "individual_purchase",
        lessonsCompleted: 2,
        lessonCount: 4,
      },
      ruleBreaks: ["completed_too_much"],
      canApprove: true,
    });
  });

  it("shows a Team Licence's Seats instead of the buyer's progress", () => {
    const priya = addLearner("Priya");
    const { purchase } = buySeats(priya.id, 3);
    raise(purchase.id, priya.id);

    const [row] = listRefundRequestsForReview(db, RefundStatus.Open, NOW);

    expect(row.figures).toEqual({
      kind: "team_licence",
      seatCount: 3,
      claimedSeatCount: 0,
    });
  });

  it("lists only the requested status, oldest first", () => {
    const first = buyForSelf(base.user.id);
    const ben = addLearner("Ben");
    const second = buyForSelf(ben.id);
    const firstId = raise(first.id, base.user.id);
    const secondId = raiseRefundRequest(
      db,
      second.id,
      ben.id,
      "Changed my mind.",
      new Date(NOW.getTime() + 60_000)
    );
    if (!secondId.ok) throw new Error(secondId.error);

    expect(
      listRefundRequestsForReview(db, RefundStatus.Open, NOW).map((r) => r.id)
    ).toEqual([firstId, secondId.refundRequestId]);

    approveRefundRequest(db, firstId, platformAdmin.id, null, NOW);

    expect(
      listRefundRequestsForReview(db, RefundStatus.Approved, NOW)
    ).toMatchObject([{ id: firstId, decidedByName: "Pat Admin" }]);
  });

  it("shows a buyer their decided requests with the decline note", () => {
    const purchase = buyForSelf(base.user.id);
    const id = raise(purchase.id, base.user.id);
    declineRefundRequest(db, id, platformAdmin.id, "Past half way.", NOW);

    expect(listRefundRequestsForBuyer(db, base.user.id)).toMatchObject([
      { id, status: RefundStatus.Declined, decisionNote: "Past half way." },
    ]);
  });

  it("lists a Team Admin's Team Licences and whether each can be refunded", () => {
    const priya = addLearner("Priya");
    buySeats(priya.id, 2);
    const { seats } = buySeats(priya.id, 2);
    claimSeat(seats[0].id, addLearner("Ben").id);

    expect(listTeamLicences(db, priya.id, NOW)).toMatchObject([
      { seatCount: 2, claimedSeatCount: 1, canRequestRefund: false },
      { seatCount: 2, claimedSeatCount: 0, canRequestRefund: true },
    ]);
  });
});

describe("telling Platform Admins about Refund Requests", () => {
  function addPlatformAdmin(name: string) {
    return db
      .insert(schema.users)
      .values({
        name,
        email: `${name.toLowerCase()}@example.com`,
        role: UserRole.Admin,
      })
      .returning()
      .get();
  }

  function plainText(notification: { text: { text: string }[] }) {
    return notification.text.map((segment) => segment.text).join("");
  }

  it("gives every Platform Admin their own New Open Refund Request, and nobody else", () => {
    const secondAdmin = addPlatformAdmin("Sam");
    const purchase = buyForSelf(base.user.id, 3, 4900);

    raise(purchase.id, base.user.id);

    for (const admin of [platformAdmin, secondAdmin]) {
      const [notification, ...rest] = listUnread(db, admin.id);
      expect(rest).toEqual([]);
      expect(plainText(notification)).toBe(
        "Test User asked for a $49.00 refund for Test Course (Individual Purchase)"
      );
      expect(notification).toMatchObject({
        important: true,
        createdAt: NOW.toISOString(),
        link: "/admin/refunds?status=open",
      });
    }
    expect(countUnread(db, base.user.id)).toBe(0);
    expect(countUnread(db, base.instructor.id)).toBe(0);
  });

  it("names the Purchase type of a Team Licence", () => {
    const { purchase } = buySeats(base.user.id, 3);

    raise(purchase.id, base.user.id);

    const [notification] = listUnread(db, platformAdmin.id);
    expect(plainText(notification)).toBe(
      "Test User asked for a $237.00 refund for Test Course (Team Licence)"
    );
  });

  it("tells nobody when the Refund Request can't be raised", () => {
    const purchase = buyForSelf(base.user.id, 30);

    const result = raiseRefundRequest(db, purchase.id, base.user.id, "Late.", NOW);

    expect(result.ok).toBe(false);
    expect(countUnread(db, platformAdmin.id)).toBe(0);
  });

  it("marks every Platform Admin's copy read once one of them approves it", () => {
    const secondAdmin = addPlatformAdmin("Sam");
    const refundRequestId = raise(buyForSelf(base.user.id).id, base.user.id);

    approveRefundRequest(db, refundRequestId, secondAdmin.id, null, NOW);

    expect(countUnread(db, platformAdmin.id)).toBe(0);
    expect(countUnread(db, secondAdmin.id)).toBe(0);
  });

  it("marks every Platform Admin's copy read once one of them declines it", () => {
    const secondAdmin = addPlatformAdmin("Sam");
    const refundRequestId = raise(buyForSelf(base.user.id).id, base.user.id);

    declineRefundRequest(db, refundRequestId, platformAdmin.id, "No.", NOW);

    expect(countUnread(db, platformAdmin.id)).toBe(0);
    expect(countUnread(db, secondAdmin.id)).toBe(0);
  });

  it("leaves the copies about other Refund Requests unread", () => {
    const first = raise(buyForSelf(base.user.id).id, base.user.id);
    const ben = addLearner("Ben");
    raise(buyForSelf(ben.id).id, ben.id);

    approveRefundRequest(db, first, platformAdmin.id, null, NOW);

    const [left, ...rest] = listUnread(db, platformAdmin.id);
    expect(rest).toEqual([]);
    expect(plainText(left)).toContain("Ben asked for");
  });
});

describe("telling the buyer about the decision", () => {
  function plainText(notification: { text: { text: string }[] }) {
    return notification.text.map((segment) => segment.text).join("");
  }

  function recordingTransport() {
    const sent: Email[] = [];
    const transport: MailTransport = {
      async send(email) {
        sent.push(email);
        return { messageId: null };
      },
    };
    return { transport, sent };
  }

  /** The buyer's one email copy, as it is handed to the mail transport. */
  async function sentEmail(buyerId: number) {
    const { transport, sent } = recordingTransport();
    await sendDueEmails(db, NOW, transport);
    const [notification] = listUnread(db, buyerId);
    const toBuyer = sent.filter((email) => email.to !== platformAdmin.email);
    expect(toBuyer).toHaveLength(1);
    return { email: toBuyer[0], notificationId: notification.id };
  }

  const FOOTER = [
    "—",
    "We always email you about refunds, because they change what you paid for or can access.",
    "Notification settings: http://localhost:5173/settings#notifications",
  ];

  it("gives the buyer a Refund Request approved Notification", () => {
    const id = raise(buyForSelf(base.user.id).id, base.user.id);

    approveRefundRequest(db, id, platformAdmin.id, null, NOW);

    const [notification, ...rest] = listUnread(db, base.user.id);
    expect(rest).toEqual([]);
    expect(notification).toMatchObject({
      kind: NotificationKind.RefundRequestApproved,
      important: true,
      actionLabel: "View course",
      link: "/courses/test-course",
    });
    expect(plainText(notification)).toBe(
      "Your refund request for Test Course was approved"
    );
  });

  it("emails the approval, saying where the money goes", async () => {
    const id = raise(buyForSelf(base.user.id).id, base.user.id);
    approveRefundRequest(db, id, platformAdmin.id, null, NOW);

    const { email, notificationId } = await sentEmail(base.user.id);

    expect(email.to).toBe("test@example.com");
    expect(email.subject).toBe(
      "Your refund request for Test Course was approved"
    );
    expect(email.body).toBe(
      [
        'Your refund request for "Test Course" was approved.',
        "We'll send your $79.00 back to the way you paid. It can take a few days to show in your account. You no longer have access to the course.",
        "",
        `View course: http://localhost:5173/notifications/${notificationId}/open`,
        "",
        ...FOOTER,
      ].join("\n")
    );
  });

  it("tells a Team Admin their Unclaimed Seats can no longer be claimed, and links to the team page", async () => {
    const priya = addLearner("Priya");
    const { purchase } = buySeats(priya.id, 2);
    const id = raise(purchase.id, priya.id);
    approveRefundRequest(db, id, platformAdmin.id, null, NOW);

    const [notification] = listUnread(db, priya.id);
    expect(notification.link).toBe("/team");
    const { email, notificationId } = await sentEmail(priya.id);

    expect(email.subject).toBe(
      "Your refund request for the Test Course Team Licence was approved"
    );
    expect(email.body).toBe(
      [
        'Your refund request for the "Test Course" Team Licence was approved.',
        "We'll send your $158.00 back to the way you paid. It can take a few days to show in your account. You no longer have access to the course, and its 2 Unclaimed Seats can no longer be claimed.",
        "",
        `View team: http://localhost:5173/notifications/${notificationId}/open`,
        "",
        ...FOOTER,
      ].join("\n")
    );
  });

  it("emails a decline, saying the buyer keeps the course and giving the note", async () => {
    const id = raise(buyForSelf(base.user.id).id, base.user.id);
    declineRefundRequest(
      db,
      id,
      platformAdmin.id,
      "You finished the course.",
      NOW
    );

    const [notification] = listUnread(db, base.user.id);
    expect(notification).toMatchObject({
      kind: NotificationKind.RefundRequestDeclined,
      important: true,
      link: "/courses/test-course",
    });
    const { email, notificationId } = await sentEmail(base.user.id);

    expect(email.subject).toBe(
      "Your refund request for Test Course was declined"
    );
    expect(email.body).toBe(
      [
        'Your refund request for "Test Course" was declined. You still have the course.',
        "Reason: You finished the course.",
        "",
        `View course: http://localhost:5173/notifications/${notificationId}/open`,
        "",
        ...FOOTER,
      ].join("\n")
    );
  });

  it("emails the decision even to a buyer who would not get informational email", () => {
    const id = raise(buyForSelf(base.user.id).id, base.user.id);

    declineRefundRequest(db, id, platformAdmin.id, "No.", NOW);

    const [notification] = listUnread(db, base.user.id);
    expect(getEmailCopy(db, notification.id)).not.toBeNull();
  });

  it("decides the Refund Request even when sending email fails", async () => {
    const id = raise(buyForSelf(base.user.id).id, base.user.id);
    const failing: MailTransport = {
      async send() {
        throw new Error("Postmark is down");
      },
    };

    const result = approveRefundRequest(db, id, platformAdmin.id, null, NOW);
    await drainOutboxInBackground(db, NOW, failing);

    expect(result.ok).toBe(true);
    expect(isEnrolled(base.user.id)).toBe(false);
    expect(countUnread(db, base.user.id)).toBe(1);
  });
});
