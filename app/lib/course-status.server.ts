import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import {
  courses,
  enrollments,
  users,
  CourseStatus,
  NotificationKind,
  NotificationSubjectType,
  UserRole,
} from "~/db/schema";
import { createNotification } from "~/lib/notifications/notifications.server";

// ─── Changing a course's status ───
// The one place a course's status changes, whether the Instructor does it from
// the course editor or a Platform Admin does it from the courses page. It reads
// the old status before writing, so callers know what kind of change happened
// (for example, a change to Archived) and who made it.
//
// A change to Archived notifies, in the same transaction, every Student
// enrolled on the course (Course Archived) and, when a Platform Admin made it,
// the course's Instructor (Course archived by a Platform Admin). Nothing is
// sent for un-archiving or any other change.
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
  changedById: number,
  now: Date = new Date()
): CourseStatusChange | null {
  return db.transaction((tx) => {
    const course = tx
      .select({
        status: courses.status,
        instructorId: courses.instructorId,
        title: courses.title,
        slug: courses.slug,
      })
      .from(courses)
      .where(eq(courses.id, courseId))
      .get();
    if (!course) return null;

    const changedBy = tx
      .select({ role: users.role, name: users.name })
      .from(users)
      .where(eq(users.id, changedById))
      .get();

    tx.update(courses)
      .set({ status: newStatus, updatedAt: now.toISOString() })
      .where(eq(courses.id, courseId))
      .run();

    const change: CourseStatusChange = {
      courseId,
      oldStatus: course.status,
      newStatus,
      instructorId: course.instructorId,
      changedById,
      changedByPlatformAdmin:
        changedBy?.role === UserRole.Admin &&
        changedById !== course.instructorId,
    };

    const archived =
      newStatus === CourseStatus.Archived &&
      course.status !== CourseStatus.Archived;
    if (archived) {
      const subject = { type: NotificationSubjectType.Course, id: courseId };
      const enrolled = tx
        .select({ userId: enrollments.userId })
        .from(enrollments)
        .where(eq(enrollments.courseId, courseId))
        .all();
      for (const { userId } of enrolled) {
        createNotification(
          tx,
          {
            recipientUserId: userId,
            kind: NotificationKind.CourseArchived,
            data: { courseTitle: course.title, courseSlug: course.slug },
            subject,
          },
          now
        );
      }

      if (changedBy && change.changedByPlatformAdmin) {
        createNotification(
          tx,
          {
            recipientUserId: course.instructorId,
            kind: NotificationKind.CourseArchivedByPlatformAdmin,
            data: {
              platformAdminName: changedBy.name,
              courseTitle: course.title,
              courseId,
            },
            subject,
          },
          now
        );
      }
    }

    return change;
  });
}
