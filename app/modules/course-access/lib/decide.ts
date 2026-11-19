import { and, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { UserRole, courses, enrollments, purchases, users } from "~/db/schema";
import { checkPppAccess } from "~/lib/ppp";
import type { Viewer } from "~/modules/viewer/index.server";

export type Db = BetterSQLite3Database<typeof schema>;

export type Course = typeof courses.$inferSelect;

/**
 * What a Viewer may do on one course. Every variant but `no-such-course`
 * carries the course, so callers never load it again.
 */
export type CourseAccessDecision =
  | { kind: "no-such-course" }
  | { kind: "signed-out"; course: Course }
  | { kind: "not-enrolled"; course: Course; userId: number }
  /**
   * Enrolled, but bought at a PPP discount in another country. Still counts
   * as enrolled for everything except reading content.
   */
  | {
      kind: "ppp-blocked";
      course: Course;
      userId: number;
      purchaseCountry: string;
      currentCountry: string;
    }
  | {
      kind: "allowed";
      course: Course;
      userId: number;
      staff: boolean;
      enrolled: boolean;
    };

export type SignedInUser = { userId: number; role: UserRole };

/**
 * Who the Viewer is on the platform, independent of any course: their user id
 * and role, or null when signed out (including an id with no user behind it).
 */
export function signedInUser(db: Db, viewer: Viewer): SignedInUser | null {
  if (viewer.userId === null) return null;
  const user = db
    .select({ id: users.id, role: users.role })
    .from(users)
    .where(eq(users.id, viewer.userId))
    .get();
  return user ? { userId: user.id, role: user.role } : null;
}

function findCourse(db: Db, courseId: number): Course | undefined {
  return db.select().from(courses).where(eq(courses.id, courseId)).get();
}

/** Staff: the course's owning Instructor or a Platform Admin. */
function isStaff(user: SignedInUser, course: Course): boolean {
  return user.role === UserRole.Admin || course.instructorId === user.userId;
}

export function decide(
  db: Db,
  viewer: Viewer,
  courseId: number
): CourseAccessDecision {
  const course = findCourse(db, courseId);
  if (!course) return { kind: "no-such-course" };

  const user = signedInUser(db, viewer);
  if (!user) return { kind: "signed-out", course };

  const { userId } = user;
  const enrollment = findEnrollment(db, userId, courseId);
  const enrolled = enrollment !== null;

  // Staff always read the content and are exempt from PPP.
  if (isStaff(user, course)) {
    return { kind: "allowed", course, userId, staff: true, enrolled };
  }

  if (!enrollment) return { kind: "not-enrolled", course, userId };

  const ppp = checkPppAccess(
    course.price,
    course.pppEnabled,
    enrollment.purchaseCountry,
    viewer.country
  );
  if (ppp.blocked && ppp.purchaseCountry && ppp.blockedCountry) {
    return {
      kind: "ppp-blocked",
      course,
      userId,
      purchaseCountry: ppp.purchaseCountry,
      currentCountry: ppp.blockedCountry,
    };
  }

  return { kind: "allowed", course, userId, staff: false, enrolled };
}

/**
 * Is the Viewer staff of one course? Enrollment and PPP play no part: an
 * enrolled Student is `not-staff` like anyone else.
 */
export type StaffDecision =
  | { kind: "no-such-course" }
  | { kind: "signed-out"; course: Course }
  | { kind: "not-staff"; course: Course; userId: number }
  | { kind: "allowed"; course: Course; userId: number };

export function decideStaff(
  db: Db,
  viewer: Viewer,
  courseId: number
): StaffDecision {
  const course = findCourse(db, courseId);
  if (!course) return { kind: "no-such-course" };

  const user = signedInUser(db, viewer);
  if (!user) return { kind: "signed-out", course };

  const { userId } = user;
  return isStaff(user, course)
    ? { kind: "allowed", course, userId }
    : { kind: "not-staff", course, userId };
}

/**
 * Has the Viewer an Enrollment, ignoring PPP? A PPP-blocked Student counts;
 * staff count only with an Enrollment of their own.
 */
export function isEnrolled(decision: CourseAccessDecision): boolean {
  return (
    decision.kind === "ppp-blocked" ||
    (decision.kind === "allowed" && decision.enrolled)
  );
}

/**
 * The Student's Enrollment on the course, with the country of the Purchase
 * that granted it (docs/adr/0013): their own Individual Purchase, or the Team
 * Licence behind their Claimed Seat. This is the country the PPP check
 * compares against.
 */
function findEnrollment(
  db: Db,
  userId: number,
  courseId: number
): { purchaseCountry: string | null } | null {
  const row = db
    .select({ purchaseCountry: purchases.country })
    .from(enrollments)
    .innerJoin(purchases, eq(purchases.id, enrollments.purchaseId))
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .get();
  return row ?? null;
}
