import { describe, it, expect, beforeEach, vi } from "vitest";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { eq } from "drizzle-orm";
import { buyCourse, buyTeamLicence, isEnrolled } from "./enrollments.server";
import { approveRefundRequest, raiseRefundRequest } from "./refunds.server";
import {
  fakeNotifications,
  type FakeNotifications,
} from "./notifications.fake.server";

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let notifications: FakeNotifications;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  notifications = fakeNotifications();
});

function buy(courseId = base.course.id, now = NOW) {
  return buyCourse(
    db,
    {
      studentId: base.user.id,
      courseId,
      amountPaid: 7900,
      country: null,
      now,
    },
    notifications
  );
}

function purchasesOf(userId: number) {
  return db
    .select()
    .from(schema.purchases)
    .where(eq(schema.purchases.userId, userId))
    .all();
}

describe("buying a course for yourself", () => {
  it("creates the Individual Purchase and the Enrollment together", async () => {
    const result = await buyCourse(
      db,
      {
        studentId: base.user.id,
        courseId: base.course.id,
        amountPaid: 3950,
        country: "IN",
        now: NOW,
      },
      notifications
    );

    expect(result).toMatchObject({
      ok: true,
      purchase: {
        userId: base.user.id,
        courseId: base.course.id,
        amountPaid: 3950,
        country: "IN",
      },
      enrollment: {
        userId: base.user.id,
        courseId: base.course.id,
        enrolledAt: NOW.toISOString(),
      },
    });
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(true);
  });

  it("records the new Purchase on the Enrollment, with no Seat", async () => {
    const result = await buy();
    if (!result.ok) throw new Error(result.error);

    expect(result.enrollment).toMatchObject({
      purchaseId: result.purchase.id,
      seatId: null,
    });
  });

  it("refuses a Student who is already enrolled, and creates no Purchase", async () => {
    await buy();

    expect(await buy()).toEqual({
      ok: false,
      reason: "already-enrolled",
      error: "You are already enrolled in this course",
    });
    expect(purchasesOf(base.user.id)).toHaveLength(1);
  });

  it("refuses a course that does not exist, and creates no Purchase", async () => {
    expect(await buy(9999)).toEqual({
      ok: false,
      reason: "no-such-course",
      error: "Course not found",
    });
    expect(purchasesOf(base.user.id)).toEqual([]);
  });

  it("leaves no Purchase when creating the Enrollment fails", async () => {
    db.$client.exec(`
      CREATE TRIGGER fail_enrollment BEFORE INSERT ON enrollments
      BEGIN SELECT RAISE(ABORT, 'enrollment failed'); END;
    `);

    await expect(buy()).rejects.toThrow("enrollment failed");

    expect(purchasesOf(base.user.id)).toEqual([]);
    expect(notifications.sent).toEqual([]);
  });

  it("re-enrols a Lapsed Student whose Individual Purchase was refunded", async () => {
    const first = await buy();
    if (!first.ok) throw new Error(first.error);

    const raised = await raiseRefundRequest(
      db,
      first.purchase.id,
      base.user.id,
      "No.",
      NOW,
      fakeNotifications()
    );
    if (!raised.ok) throw new Error(raised.error);
    const platformAdmin = db
      .insert(schema.users)
      .values({
        name: "Pat Admin",
        email: "pat@example.com",
        role: schema.UserRole.Admin,
      })
      .returning()
      .get();
    await approveRefundRequest(
      db,
      raised.refundRequestId,
      platformAdmin.id,
      null,
      NOW,
      fakeNotifications()
    );
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(false);

    const later = new Date(2026, 9, 20, 12, 0, 0);
    const reEnrolled = await buy(base.course.id, later);
    if (!reEnrolled.ok) throw new Error(reEnrolled.error);
    expect(reEnrolled.enrollment).toMatchObject({
      enrolledAt: later.toISOString(),
      purchaseId: reEnrolled.purchase.id,
    });
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(true);

    // The Instructor hears about the re-enrolment too, as a new Enrollment.
    expect(notifications.sent).toHaveLength(2);
    expect(notifications.sent[1]).toMatchObject({
      kind: "new-enrollment",
      recipient: { id: base.instructor.id },
      idempotencyKey: `enrollment:${reEnrolled.enrollment.id}`,
    });
    const [firstKey, secondKey] = notifications.sent.map(
      (n) => n.idempotencyKey
    );
    expect(firstKey).not.toBe(secondKey);
  });
});

describe("buying a Team Licence", () => {
  function buyLicence(seats: number) {
    return buyTeamLicence(db, {
      buyerId: base.user.id,
      courseId: base.course.id,
      amountPaid: 7900 * seats,
      country: "IN",
      seats,
      now: NOW,
    });
  }

  it("creates the Purchase and its Unclaimed Seats", () => {
    const licence = buyLicence(3);

    expect(licence.purchase).toMatchObject({
      userId: base.user.id,
      courseId: base.course.id,
      amountPaid: 23700,
      country: "IN",
      createdAt: NOW.toISOString(),
    });
    expect(licence.seats).toHaveLength(3);
    for (const seat of licence.seats) {
      expect(seat).toMatchObject({
        courseId: base.course.id,
        purchaseId: licence.purchase.id,
        redeemedByUserId: null,
      });
    }
    expect(new Set(licence.seats.map((s) => s.code)).size).toBe(3);
  });

  it("creates no Enrollment for the buyer", () => {
    buyLicence(2);

    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(false);
  });

  it("still lets the buyer buy the course for themselves", async () => {
    buyLicence(1);

    expect(await buy()).toMatchObject({ ok: true });
  });

  it("puts every Team Licence a Team Admin buys on the same team", () => {
    const first = buyLicence(1);
    const second = buyLicence(1);

    expect(second.seats[0].teamId).toBe(first.seats[0].teamId);
  });
});

describe("at most one Enrollment per Student and course", () => {
  it("is enforced by the database", async () => {
    const result = await buy();
    if (!result.ok) throw new Error(result.error);

    expect(() =>
      db
        .insert(schema.enrollments)
        .values({
          userId: base.user.id,
          courseId: base.course.id,
          purchaseId: result.purchase.id,
        })
        .run()
    ).toThrow(/UNIQUE constraint failed/);
  });
});

describe("the new Enrollment Notification", () => {
  it("tells the course's Instructor which Student enrolled on which course", async () => {
    const result = await buy();
    if (!result.ok) throw new Error(result.error);

    expect(notifications.sent).toEqual([
      {
        kind: "new-enrollment",
        recipient: {
          id: base.instructor.id,
          name: "Test Instructor",
          email: "instructor@example.com",
          avatarUrl: null,
        },
        actor: {
          id: base.user.id,
          name: "Test User",
          email: "test@example.com",
          avatarUrl: null,
        },
        data: {
          enrollmentId: result.enrollment.id,
          courseId: base.course.id,
          courseTitle: "Test Course",
          url: `/instructor/${base.course.id}/students`,
        },
        idempotencyKey: `enrollment:${result.enrollment.id}`,
      },
    ]);
  });

  it("is not sent when buying is refused", async () => {
    await buy();
    notifications.sent.length = 0;

    await buy();
    await buy(9999);

    expect(notifications.sent).toEqual([]);
  });

  it("is logged when the port fails, and the Enrollment still succeeds", async () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => {});
    notifications.failWith(new Error("Knock is down"));

    const result = await buy();

    expect(result).toMatchObject({ ok: true });
    expect(isEnrolled(db, base.user.id, base.course.id)).toBe(true);
    expect(consoleError).toHaveBeenCalledWith(
      expect.stringContaining("enrollment:"),
      "Knock is down"
    );
    consoleError.mockRestore();
  });
});
