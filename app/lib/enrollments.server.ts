import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { and, eq } from "drizzle-orm";
import crypto from "crypto";
import {
  TeamMemberRole,
  coupons,
  courses,
  enrollments,
  purchases,
  teamMembers,
  teams,
} from "~/db/schema";
import {
  sendSafely,
  findNotificationPerson,
  type Notifications,
} from "~/lib/notifications.server";

// docs/adr/0013: every Enrollment records the Purchase that granted it, and
// the Seat too when it came from a Claimed Seat.

export type Db = BetterSQLite3Database<typeof schema>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Queryable = Db | Tx;

type Enrollment = typeof enrollments.$inferSelect;
type Purchase = typeof purchases.$inferSelect;
type Seat = typeof coupons.$inferSelect;

/** Whether the Student has an Enrollment on the course right now. */
export function isEnrolled(
  db: Queryable,
  studentId: number,
  courseId: number
): boolean {
  return !!db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(
      and(eq(enrollments.userId, studentId), eq(enrollments.courseId, courseId))
    )
    .get();
}

const ALREADY_ENROLLED = {
  ok: false,
  reason: "already-enrolled",
  error: "You are already enrolled in this course",
} as const;

export type EnrollResult =
  { ok: true; enrollment: Enrollment } | typeof ALREADY_ENROLLED;

/**
 * What granted an Enrollment: the Student's own Individual Purchase, or a
 * Claimed Seat together with its Team Licence's Purchase.
 */
export type EnrollmentGrant = { purchaseId: number; seatId?: number };

/**
 * Gives the Student an Enrollment granted by `grant`, inside the caller's
 * transaction. Once that transaction commits, the caller must call
 * `notifyInstructorOfEnrollment` with the new Enrollment.
 */
export function enrollStudentInTransaction(
  db: Queryable,
  studentId: number,
  courseId: number,
  grant: EnrollmentGrant,
  now: Date
): EnrollResult {
  if (isEnrolled(db, studentId, courseId)) return ALREADY_ENROLLED;

  const enrollment = db
    .insert(enrollments)
    .values({
      userId: studentId,
      courseId,
      purchaseId: grant.purchaseId,
      seatId: grant.seatId ?? null,
      enrolledAt: now.toISOString(),
    })
    .returning()
    .get();

  return { ok: true, enrollment };
}

export type BuyCourseResult =
  | { ok: true; purchase: Purchase; enrollment: Enrollment }
  | typeof ALREADY_ENROLLED
  | { ok: false; reason: "no-such-course"; error: string };

/** What a Student asks for when buying a course for themselves. */
export type IndividualPurchaseRequest = {
  studentId: number;
  courseId: number;
  amountPaid: number;
  country: string | null;
  now: Date;
};

/** Carries a refusal out of the transaction, so the Purchase rolls back. */
class Refused extends Error {
  constructor(readonly refusal: typeof ALREADY_ENROLLED) {
    super(refusal.error);
  }
}

/**
 * Buys a course for the Student: creates their Individual Purchase and its
 * Enrollment, linked to it, in one transaction, or neither. Refused if the
 * course doesn't exist or the Student is already enrolled. Once the
 * transaction is done, the new Enrollment Notification is sent.
 */
export async function buyCourse(
  db: Db,
  request: IndividualPurchaseRequest,
  notifications: Notifications
): Promise<BuyCourseResult> {
  const { studentId, courseId, amountPaid, country, now } = request;
  let result: BuyCourseResult;
  try {
    result = db.transaction((tx): BuyCourseResult => {
      const course = tx
        .select({ id: courses.id })
        .from(courses)
        .where(eq(courses.id, courseId))
        .get();
      if (!course) {
        return {
          ok: false,
          reason: "no-such-course",
          error: "Course not found",
        };
      }

      const created = tx
        .insert(purchases)
        .values({
          userId: studentId,
          courseId,
          amountPaid,
          country,
          createdAt: now.toISOString(),
        })
        .returning()
        .get();
      const enrolled = enrollStudentInTransaction(
        tx,
        studentId,
        courseId,
        { purchaseId: created.id },
        now
      );
      // Never a Purchase without its Enrollment: throwing rolls it back.
      if (!enrolled.ok) throw new Refused(enrolled);
      return { ok: true, purchase: created, enrollment: enrolled.enrollment };
    });
  } catch (error) {
    if (error instanceof Refused) return error.refusal;
    throw error;
  }
  if (result.ok) {
    await notifyInstructorOfEnrollment(db, result.enrollment, notifications);
  }
  return result;
}

/** What a Team Admin asks for when buying a Team Licence for others. */
export type TeamLicenceRequest = {
  buyerId: number;
  courseId: number;
  amountPaid: number;
  country: string | null;
  seats: number;
  now: Date;
};

export type TeamLicence = {
  purchase: Purchase;
  team: typeof teams.$inferSelect;
  seats: Seat[];
};

/**
 * Buys a Team Licence: the Purchase and its Unclaimed Seats on the buyer's
 * team (created on their first Team Licence), in one transaction. It grants
 * Seats, not an Enrollment: the buyer can't take the course through it.
 */
export function buyTeamLicence(
  db: Db,
  request: TeamLicenceRequest
): TeamLicence {
  const { buyerId, courseId, amountPaid, country, seats, now } = request;
  return db.transaction((tx): TeamLicence => {
    const purchase = tx
      .insert(purchases)
      .values({
        userId: buyerId,
        courseId,
        amountPaid,
        country,
        createdAt: now.toISOString(),
      })
      .returning()
      .get();
    const team = teamOfTeamAdmin(tx, buyerId);
    const created = Array.from({ length: seats }, () =>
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
    return { purchase, team, seats: created };
  });
}

/** The team the Team Admin buys for, created on their first Team Licence. */
function teamOfTeamAdmin(tx: Tx, teamAdminId: number) {
  const existing = tx
    .select({ team: teams })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(
      and(
        eq(teamMembers.userId, teamAdminId),
        eq(teamMembers.role, TeamMemberRole.Admin)
      )
    )
    .get();
  if (existing) return existing.team;

  const team = tx.insert(teams).values({}).returning().get();
  tx.insert(teamMembers)
    .values({
      teamId: team.id,
      userId: teamAdminId,
      role: TeamMemberRole.Admin,
    })
    .run();
  return team;
}

/**
 * Sends the new Enrollment Notification to the course's Instructor. Their
 * Enrollments preference is off until they opt in; Knock applies it.
 */
export async function notifyInstructorOfEnrollment(
  db: Db,
  enrollment: Enrollment,
  notifications: Notifications
) {
  const course = db
    .select({ title: courses.title, instructorId: courses.instructorId })
    .from(courses)
    .where(eq(courses.id, enrollment.courseId))
    .get();
  if (!course) return;
  const recipient = findNotificationPerson(db, course.instructorId);
  const actor = findNotificationPerson(db, enrollment.userId);
  if (!recipient || !actor) return;

  await sendSafely(
    notifications,
    {
      kind: "new-enrollment",
      recipient,
      actor,
      data: {
        enrollmentId: enrollment.id,
        courseId: enrollment.courseId,
        courseTitle: course.title,
        url: `/instructor/${enrollment.courseId}/students`,
      },
    },
    `enrollment:${enrollment.id}`
  );
}
