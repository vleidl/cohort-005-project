import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { RefundStatus, UserRole } from "~/db/schema";
import { claimSeat } from "./seats.server";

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
  const team = db.insert(schema.teams).values({}).returning().get();
  const purchase = db
    .insert(schema.purchases)
    .values({
      userId: teamAdmin.id,
      courseId: base.course.id,
      amountPaid: 7900 * seats,
      country,
    })
    .returning()
    .get();
  const codes = Array.from({ length: seats }, (_, i) => {
    const code = `SEAT-${purchase.id}-${i}`;
    db.insert(schema.coupons)
      .values({
        teamId: team.id,
        courseId: base.course.id,
        code,
        purchaseId: purchase.id,
      })
      .run();
    return code;
  });
  return { purchase, codes };
}

describe("claimSeat", () => {
  it("enrols the Student and reports the Team Admin and the Seat counts", () => {
    const { purchase, codes } = buyTeamLicence(3);

    const result = claimSeat(db, codes[0], base.user.id, "DE");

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
    claimSeat(db, codes[0], addStudent("Sam").id, "DE");

    const result = claimSeat(db, codes[1], base.user.id, "DE");

    if (!result.ok) throw new Error(result.error);
    expect(result.claimedSeats).toBe(2);
    expect(result.totalSeats).toBe(2);
  });

  it("refuses a Claimed Seat", () => {
    const { codes } = buyTeamLicence(2);
    claimSeat(db, codes[0], addStudent("Sam").id, "DE");

    const result = claimSeat(db, codes[0], base.user.id, "DE");

    expect(result).toEqual({
      ok: false,
      error: "Coupon has already been redeemed",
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

    const result = claimSeat(db, codes[0], base.user.id, "DE");

    expect(result.ok).toBe(false);
  });

  it("refuses a Student who is already enrolled", () => {
    const { codes } = buyTeamLicence(2);
    db.insert(schema.enrollments)
      .values({ userId: base.user.id, courseId: base.course.id })
      .run();

    const result = claimSeat(db, codes[0], base.user.id, "DE");

    expect(result).toEqual({
      ok: false,
      error: "You are already enrolled in this course",
    });
  });

  it("refuses a Student in a different country from the Team Admin", () => {
    const { codes } = buyTeamLicence(2, "DE");

    const result = claimSeat(db, codes[0], base.user.id, "FR");

    expect(result.ok).toBe(false);
  });

  it("refuses a code that isn't a Seat", () => {
    expect(claimSeat(db, "NOPE", base.user.id, "DE")).toEqual({
      ok: false,
      error: "Coupon not found",
    });
  });
});
