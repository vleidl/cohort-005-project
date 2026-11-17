import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { NotificationKind, RefundStatus, UserRole } from "~/db/schema";
import { buyTeamLicence as buyTeamLicenceFor, claimSeat } from "./seats.server";
import { listUnread } from "~/lib/notifications/notifications.server";

const NOW = new Date("2026-03-01T12:00:00Z");

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let teamAdmin: typeof schema.users.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  teamAdmin = addStudent("Alex");
});

function addStudent(name: string) {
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

function buyTeamLicence(seats: number, country: string | null = "DE") {
  const { purchase, seats: bought } = buyTeamLicenceFor(
    db,
    {
      userId: teamAdmin.id,
      courseId: base.course.id,
      amountPaid: 7900 * seats,
      country,
      quantity: seats,
    },
    NOW
  );
  return { purchase, codes: bought.map((seat) => seat.code) };
}

function lastSeatNotifications() {
  return listUnread(db, teamAdmin.id).filter(
    (n) => n.kind === NotificationKind.LastUnclaimedSeatClaimed
  );
}

describe("claimSeat", () => {
  it("enrols the Student and reports the Team Admin and the Seat counts", () => {
    const { purchase, codes } = buyTeamLicence(3);

    const result = claimSeat(db, codes[0], base.user.id, "DE", NOW);

    if (!result.ok) throw new Error(result.error);
    expect(result.enrollment.userId).toBe(base.user.id);
    expect(result.enrollment.courseId).toBe(base.course.id);
    expect(result.teamLicenceId).toBe(purchase.id);
    expect(result.teamAdmin.id).toBe(teamAdmin.id);
    expect(result.teamAdmin.name).toBe("Alex");
    expect(result.student.id).toBe(base.user.id);
    expect(result.student.name).toBe("Test User");
    expect(result.claimedSeats).toBe(1);
    expect(result.totalSeats).toBe(3);
  });

  it("counts every claim on the Team Licence, up to the last Unclaimed Seat", () => {
    const { codes } = buyTeamLicence(2);
    claimSeat(db, codes[0], addStudent("Sam").id, "DE", NOW);

    const result = claimSeat(db, codes[1], base.user.id, "DE", NOW);

    if (!result.ok) throw new Error(result.error);
    expect(result.claimedSeats).toBe(2);
    expect(result.totalSeats).toBe(2);
  });

  it("refuses a Claimed Seat", () => {
    const { codes } = buyTeamLicence(2);
    claimSeat(db, codes[0], addStudent("Sam").id, "DE", NOW);

    const result = claimSeat(db, codes[0], base.user.id, "DE", NOW);

    expect(result).toEqual({
      ok: false,
      error: "This seat has already been claimed.",
    });
  });

  it("refuses a Seat while its Team Licence has an Open Refund Request", () => {
    const { purchase, codes } = buyTeamLicence(2);
    db.insert(schema.refunds)
      .values({
        purchaseId: purchase.id,
        status: RefundStatus.Open,
        reason: "Wrong course",
      })
      .run();

    const result = claimSeat(db, codes[0], base.user.id, "DE", NOW);

    expect(result.ok).toBe(false);
  });

  it("refuses a Student who is already enrolled", () => {
    const { codes } = buyTeamLicence(2);
    db.insert(schema.enrollments)
      .values({ userId: base.user.id, courseId: base.course.id })
      .run();

    const result = claimSeat(db, codes[0], base.user.id, "DE", NOW);

    expect(result).toEqual({
      ok: false,
      error: "You are already enrolled in this course",
    });
  });

  it("refuses a Student in a different country from the Team Admin", () => {
    const { codes } = buyTeamLicence(2, "DE");

    const result = claimSeat(db, codes[0], base.user.id, "FR", NOW);

    expect(result).toEqual({
      ok: false,
      error:
        "This seat can only be claimed from the country the Team Licence was bought in.",
    });
  });

  it("refuses a code that isn't a Seat", () => {
    expect(claimSeat(db, "NOPE", base.user.id, "DE", NOW)).toEqual({
      ok: false,
      error: "This seat doesn't exist. Check the link you were given.",
    });
  });
});

describe("claimSeat notifies the Team Admin", () => {
  it("tells the Team Admin who claimed a Seat and how many are claimed", () => {
    const { codes } = buyTeamLicence(3);

    claimSeat(db, codes[0], base.user.id, "DE", NOW);

    const unread = listUnread(db, teamAdmin.id);
    expect(unread).toHaveLength(1);
    expect(unread[0].kind).toBe(NotificationKind.SeatClaimed);
    expect(unread[0].important).toBe(false);
    expect(unread[0].text).toEqual([
      { text: "Test User", bold: true },
      { text: " claimed a Seat on " },
      { text: "Test Course", bold: true },
      { text: " (1 of 3)" },
    ]);
    expect(unread[0].actionLabel).toBe("View team");
    expect(unread[0].link).toBe("/team");
  });

  it("tells the Team Admin, once, when two claims take the last Unclaimed Seats", () => {
    const { codes } = buyTeamLicence(2);

    claimSeat(db, codes[0], addStudent("Sam").id, "DE", NOW);
    claimSeat(db, codes[1], base.user.id, "DE", NOW);

    const lastSeat = lastSeatNotifications();
    expect(lastSeat).toHaveLength(1);
    expect(lastSeat[0].important).toBe(true);
    expect(lastSeat[0].text).toEqual([
      { text: "The last Seat on " },
      { text: "Test Course", bold: true },
      { text: " was claimed (2 of 2)" },
    ]);
    expect(lastSeat[0].actionLabel).toBe("Buy more Seats");
    expect(lastSeat[0].link).toBe("/courses/test-course/purchase?mode=team");
  });

  it("tells the Team Admin nothing about a blocked claim", () => {
    const { codes } = buyTeamLicence(1);
    db.insert(schema.enrollments)
      .values({ userId: base.user.id, courseId: base.course.id })
      .run();

    claimSeat(db, codes[0], base.user.id, "DE", NOW);

    expect(listUnread(db, teamAdmin.id)).toEqual([]);
  });

  it("marks the last Seat Notification read once more Seats are bought", () => {
    const { codes } = buyTeamLicence(1);
    claimSeat(db, codes[0], base.user.id, "DE", NOW);
    expect(lastSeatNotifications()).toHaveLength(1);

    buyTeamLicence(5);

    expect(lastSeatNotifications()).toEqual([]);
  });

  it("marks the last Seat Notification read once another of the Team Admin's Seats on the course is claimed", () => {
    const larger = buyTeamLicence(5);
    const smaller = buyTeamLicence(1);
    claimSeat(db, smaller.codes[0], base.user.id, "DE", NOW);
    expect(lastSeatNotifications()).toHaveLength(1);

    claimSeat(db, larger.codes[0], addStudent("Sam").id, "DE", NOW);

    expect(lastSeatNotifications()).toEqual([]);
  });
});
