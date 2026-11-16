import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import { courses, users, CourseStatus, UserRole } from "~/db/schema";

// ─── Changing a course's status ───
// The one place a course's status changes, whether the Instructor does it from
// the course editor or a Platform Admin does it from the courses page. It reads
// the old status before writing, so callers know what kind of change happened
// (for example, a change to Archived) and who made it.
//
// Takes the database first, so tests can hand in an in-memory one.

type Db = BetterSQLite3Database<typeof schema>;

export type CourseStatusChange = {
  courseId: number;
  oldStatus: CourseStatus;
  newStatus: CourseStatus;
  instructorId: number;
  changedById: number;
  /** True when a Platform Admin changed the status of someone else's course. */
  changedByPlatformAdmin: boolean;
};

/** Returns null when the course does not exist. */
export function changeCourseStatus(
  db: Db,
  courseId: number,
  newStatus: CourseStatus,
  changedById: number
): CourseStatusChange | null {
  return db.transaction((tx) => {
    const course = tx
      .select({ status: courses.status, instructorId: courses.instructorId })
      .from(courses)
      .where(eq(courses.id, courseId))
      .get();
    if (!course) return null;

    const changedBy = tx
      .select({ role: users.role })
      .from(users)
      .where(eq(users.id, changedById))
      .get();

    tx.update(courses)
      .set({ status: newStatus, updatedAt: new Date().toISOString() })
      .where(eq(courses.id, courseId))
      .run();

    return {
      courseId,
      oldStatus: course.status,
      newStatus,
      instructorId: course.instructorId,
      changedById,
      changedByPlatformAdmin:
        changedBy?.role === UserRole.Admin &&
        changedById !== course.instructorId,
    };
  });
}
