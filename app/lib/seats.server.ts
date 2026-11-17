import { and, eq, sql } from "drizzle-orm";
import crypto from "crypto";
import {
  coupons,
  courses,
  enrollments,
  NotificationKind,
  NotificationSubjectType,
  purchases,
  teamMembers,
  TeamMemberRole,
  teams,
  users,
} from "~/db/schema";
import type { Db, Tx } from "~/db/types";
import { getSeatAvailability } from "~/lib/refunds.server";
import {
  createNotification,
  markReadBySubject,
} from "~/lib/notifications/notifications.server";

// Every function takes the database first, so tests can hand in an in-memory
// one, and `now` last.

// ─── Buying a Team Licence ───

export type TeamLicenceOrder = {
  /** The Team Admin buying it. */
  userId: number;
  courseId: number;
  /** Integer cents (docs/adr/0005). */
  amountPaid: number;
  country: string | null;
  /** How many Seats it grants. */
  quantity: number;
};

export type BoughtTeamLicence = {
  purchase: typeof purchases.$inferSelect;
  team: typeof teams.$inferSelect;
  seats: (typeof coupons.$inferSelect)[];
};

/**
 * A Team Admin buys a Team Licence with `quantity` Seats on a course. Their
 * team is created on their first Team Licence. Buying more Seats marks read
 * the Team Admin's Notifications that they had run out of Seats on the course.
 */
export function buyTeamLicence(
  db: Db,
  order: TeamLicenceOrder,
  now: Date
): BoughtTeamLicence {
  const { userId, courseId, amountPaid, country, quantity } = order;
  return db.transaction((tx): BoughtTeamLicence => {
    const purchase = tx
      .insert(purchases)
      .values({
        userId,
        courseId,
        amountPaid,
        country,
        createdAt: now.toISOString(),
      })
      .returning()
      .get();
    const team = getOrCreateTeamForAdmin(tx, userId);
    const seats = Array.from({ length: quantity }, () =>
      tx
        .insert(coupons)
        .values({
          teamId: team.id,
          courseId,
          code: crypto.randomBytes(12).toString("base64url"),
          purchaseId: purchase.id,
        })
        .returning()
        .get()
    );

    markOutOfSeatsRead(tx, userId, courseId, now);

    return { purchase, team, seats };
  });
}

function getOrCreateTeamForAdmin(tx: Tx, userId: number) {
  const membership = tx
    .select({ teamId: teamMembers.teamId })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, TeamMemberRole.Admin)
      )
    )
    .get();
  const existing = membership
    ? tx.select().from(teams).where(eq(teams.id, membership.teamId)).get()
    : undefined;
  if (existing) return existing;

  const team = tx.insert(teams).values({}).returning().get();
  tx.insert(teamMembers)
    .values({ teamId: team.id, userId, role: TeamMemberRole.Admin })
    .run();
  return team;
}

// ─── Claiming a Seat ───

export const SEAT_NOT_FOUND =
  "This seat doesn't exist. Check the link you were given.";
export const SEAT_ALREADY_CLAIMED = "This seat has already been claimed.";
export const SEAT_WRONG_COUNTRY =
  "This seat can only be claimed from the country the Team Licence was bought in.";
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
 *
 * The Team Admin is told about the claim in the same transaction.
 */
export function claimSeat(
  db: Db,
  code: string,
  userId: number,
  userCountry: string,
  now: Date
): ClaimSeatResult {
  return db.transaction(
    (tx): ClaimSeatResult => {
      const seat = tx.select().from(coupons).where(eq(coupons.code, code)).get();
      if (!seat) {
        return { ok: false, error: SEAT_NOT_FOUND };
      }

      if (seat.redeemedByUserId !== null) {
        return { ok: false, error: SEAT_ALREADY_CLAIMED };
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
        return { ok: false, error: SEAT_NOT_FOUND };
      }

      if (teamLicence.country && teamLicence.country !== userCountry) {
        return { ok: false, error: SEAT_WRONG_COUNTRY };
      }

      tx.update(coupons)
        .set({ redeemedByUserId: userId, redeemedAt: now.toISOString() })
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
      const course = tx
        .select({ title: courses.title, slug: courses.slug })
        .from(courses)
        .where(eq(courses.id, seat.courseId))
        .get();
      if (!course) {
        throw new Error("Seat claim is missing its course");
      }

      const claimedSeats = counts?.claimed ?? 0;
      const totalSeats = counts?.total ?? 0;

      createNotification(
        tx,
        {
          recipientUserId: teamAdmin.id,
          kind: NotificationKind.SeatClaimed,
          data: {
            studentName: student.name,
            courseTitle: course.title,
            claimedSeats,
            totalSeats,
          },
          subject: teamLicenceSubject(teamLicence.id),
        },
        now
      );

      // A claim means the Team Admin still had Seats to hand out on the
      // course, so an earlier "last Seat" Notification is out of date.
      markOutOfSeatsRead(tx, teamAdmin.id, seat.courseId, now);

      // The count runs inside the claim's write lock, so exactly one claim
      // sees the last Unclaimed Seat go.
      if (claimedSeats === totalSeats) {
        createNotification(
          tx,
          {
            recipientUserId: teamAdmin.id,
            kind: NotificationKind.LastUnclaimedSeatClaimed,
            data: {
              courseTitle: course.title,
              courseSlug: course.slug,
              totalSeats,
            },
            subject: teamLicenceSubject(teamLicence.id),
          },
          now
        );
      }

      return {
        ok: true,
        enrollment,
        teamLicenceId: teamLicence.id,
        teamAdmin,
        student,
        claimedSeats,
        totalSeats,
      };
    },
    { behavior: "immediate" }
  );
}

function getPerson(tx: Tx, id: number): Person | undefined {
  return tx
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(eq(users.id, id))
    .get();
}

// ─── Notifications ───

/** A Last Unclaimed Seat Notification is about its Team Licence's Purchase. */
function teamLicenceSubject(teamLicenceId: number) {
  return { type: NotificationSubjectType.Purchase, id: teamLicenceId };
}

/**
 * Once the Team Admin has Seats to hand out on the course again, nobody
 * needs to act on "the last Seat was claimed" any more.
 */
function markOutOfSeatsRead(
  tx: Tx,
  teamAdminId: number,
  courseId: number,
  now: Date
) {
  const teamLicences = tx
    .select({ id: purchases.id })
    .from(purchases)
    .where(
      and(eq(purchases.userId, teamAdminId), eq(purchases.courseId, courseId))
    )
    .all();
  for (const teamLicence of teamLicences) {
    markReadBySubject(
      tx,
      [NotificationKind.LastUnclaimedSeatClaimed],
      teamLicenceSubject(teamLicence.id),
      now
    );
  }
}
