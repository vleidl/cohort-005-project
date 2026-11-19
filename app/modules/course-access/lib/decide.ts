import { and, eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import {
  UserRole,
  courses,
  enrollments,
  purchases,
  users,
} from "~/db/schema";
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

export function decide(
  db: Db,
  viewer: Viewer,
  courseId: number
): CourseAccessDecision {
  const course = db.select().from(courses).where(eq(courses.id, courseId)).get();
  if (!course) return { kind: "no-such-course" };

  const user =
    viewer.userId === null
      ? undefined
      : db.select().from(users).where(eq(users.id, viewer.userId)).get();
  if (!user) return { kind: "signed-out", course };

  const userId = user.id;
  const enrolled = !!db
    .select({ id: enrollments.id })
    .from(enrollments)
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .get();

  // Staff: the owning Instructor or a Platform Admin. Staff always read the
  // content and are exempt from PPP.
  const staff =
    user.role === UserRole.Admin || course.instructorId === userId;
  if (staff) return { kind: "allowed", course, userId, staff, enrolled };

  if (!enrolled) return { kind: "not-enrolled", course, userId };

  const ppp = checkPppAccess(
    course.price,
    course.pppEnabled,
    purchaseCountry(db, userId, courseId),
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

  return { kind: "allowed", course, userId, staff, enrolled };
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

export type SignedInUser ={ userId: number; role: UserRole };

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

/**
 * The country of the Purchase that granted the Student's Enrollment
 * (docs/adr/0013): their own Individual Purchase, or the Team Licence behind
 * their Claimed Seat. This is the country the PPP check compares against.
 */
function purchaseCountry(db: Db, userId: number, courseId: number) {
  const purchase = db
    .select({ country: purchases.country })
    .from(enrollments)
    .innerJoin(purchases, eq(purchases.id, enrollments.purchaseId))
    .where(
      and(eq(enrollments.userId, userId), eq(enrollments.courseId, courseId))
    )
    .get();
  return purchase?.country ?? null;
}
