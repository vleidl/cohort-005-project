import { and, eq, sql } from "drizzle-orm";
import { coupons, enrollments, purchases, users } from "~/db/schema";
import { getSeatAvailability, type Db } from "~/lib/refunds.server";

// ─── Claiming a Seat ───
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention).

export const SEAT_ON_HOLD =
  "This seat can't be claimed right now. Ask the person who shared it with you.";
export const SEAT_REFUNDED =
  "This seat is no longer available. Ask the person who shared it with you.";

type Person = { id: number; name: string; email: string };

export type ClaimSeatResult =
  | {
      ok: true;
      enrollment: typeof enrollments.$inferSelect;
      /** The Purchase that is the Team Licence the Seat belongs to. */
      teamLicenceId: number;
      /** The buyer of the Team Licence. */
      teamAdmin: Person;
      student: Person;
      /** Claimed Seats on the Team Licence, this claim included. */
      claimedSeats: number;
      totalSeats: number;
    }
  | { ok: false; error: string };

/**
 * A Student claims the Seat with this code and is enrolled on its course.
 *
 * The checks, the claim and the count of the Team Licence's Claimed Seats run
 * in one transaction that takes SQLite's write lock up front, so two claims at
 * the same moment see each other's write and can't both (or neither) see the
 * last Unclaimed Seat go.
 */
export function claimSeat(
  db: Db,
  code: string,
  userId: number,
  userCountry: string
): ClaimSeatResult {
  return db.transaction(
    (tx): ClaimSeatResult => {
      const seat = tx.select().from(coupons).where(eq(coupons.code, code)).get();
      if (!seat) {
        return { ok: false, error: "Coupon not found" };
      }

      if (seat.redeemedByUserId !== null) {
        return { ok: false, error: "Coupon has already been redeemed" };
      }

      const availability = getSeatAvailability(tx, seat);
      if (availability === "on_hold") {
        return { ok: false, error: SEAT_ON_HOLD };
      }
      if (availability === "refunded") {
        return { ok: false, error: SEAT_REFUNDED };
      }

      const existingEnrollment = tx
        .select({ id: enrollments.id })
        .from(enrollments)
        .where(
          and(
            eq(enrollments.userId, userId),
            eq(enrollments.courseId, seat.courseId)
          )
        )
        .get();
      if (existingEnrollment) {
        return { ok: false, error: "You are already enrolled in this course" };
      }

      const teamLicence = tx
        .select()
        .from(purchases)
        .where(eq(purchases.id, seat.purchaseId))
        .get();
      if (!teamLicence) {
        return { ok: false, error: "Coupon not found" };
      }

      if (teamLicence.country && teamLicence.country !== userCountry) {
        return {
          ok: false,
          error:
            "This coupon can only be redeemed from the same country as the purchaser",
        };
      }

      tx.update(coupons)
        .set({ redeemedByUserId: userId, redeemedAt: new Date().toISOString() })
        .where(eq(coupons.id, seat.id))
        .run();

      const enrollment = tx
        .insert(enrollments)
        .values({ userId, courseId: seat.courseId })
        .returning()
        .get();

      const counts = tx
        .select({
          total: sql<number>`count(*)`,
          claimed: sql<number>`count(${coupons.redeemedByUserId})`,
        })
        .from(coupons)
        .where(eq(coupons.purchaseId, teamLicence.id))
        .get();

      const teamAdmin = getPerson(tx, teamLicence.userId);
      const student = getPerson(tx, userId);
      if (!teamAdmin || !student) {
        throw new Error("Seat claim is missing its Team Admin or Student");
      }

      return {
        ok: true,
        enrollment,
        teamLicenceId: teamLicence.id,
        teamAdmin,
        student,
        claimedSeats: counts?.claimed ?? 0,
        totalSeats: counts?.total ?? 0,
      };
    },
    { behavior: "immediate" }
  );
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

function getPerson(tx: Tx, id: number): Person | undefined {
  return tx
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, id))
    .get();
}
