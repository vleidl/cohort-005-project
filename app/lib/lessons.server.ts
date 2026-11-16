import { eq } from "drizzle-orm";
import {
  courses,
  enrollments,
  lessons,
  modules,
  CourseStatus,
  NotificationKind,
  NotificationSubjectType,
} from "~/db/schema";
import { createNotification } from "~/lib/notifications/notifications.server";
import type { Db } from "~/lib/refunds.server";

// ─── Updating a lesson ───
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention).

export type Lesson = typeof lessons.$inferSelect;

/** The fields an Instructor can change. A field left out stays as it is. */
export type LessonChanges = {
  title?: string;
  content?: string;
  videoUrl?: string;
  durationMinutes?: number;
  githubRepoUrl?: string;
};

export type UpdateLessonResult = {
  lesson: Lesson;
  /** The lesson had no video before this update and has one now. */
  gotFirstVideo: boolean;
  coursePublished: boolean;
};

/**
 * Applies an Instructor's changes to a lesson, reading the lesson as it was in
 * the same transaction as the write. A lesson in a Published course getting
 * its first video tells every Student currently enrolled, in that transaction.
 */
export function updateLesson(
  db: Db,
  lessonId: number,
  changes: LessonChanges,
  now: Date = new Date()
): UpdateLessonResult {
  return db.transaction((tx) => {
    const before = tx
      .select({
        lesson: lessons,
        course: {
          id: courses.id,
          slug: courses.slug,
          title: courses.title,
          status: courses.status,
        },
      })
      .from(lessons)
      .innerJoin(modules, eq(lessons.moduleId, modules.id))
      .innerJoin(courses, eq(modules.courseId, courses.id))
      .where(eq(lessons.id, lessonId))
      .get();

    if (!before) {
      throw new Error("Lesson not found");
    }

    // Drizzle leaves out undefined fields, but refuses an update with none.
    const hasChanges = Object.values(changes).some(
      (value) => value !== undefined
    );

    const lesson = !hasChanges
      ? before.lesson
      : tx
          .update(lessons)
          .set(changes)
          .where(eq(lessons.id, lessonId))
          .returning()
          .get();

    // A video can't be cleared, so "no video before" means "first".
    const gotFirstVideo = !before.lesson.videoUrl && !!lesson.videoUrl;
    const coursePublished = before.course.status === CourseStatus.Published;

    if (gotFirstVideo && coursePublished) {
      // A Lapsed Student has no Enrollment, so isn't told.
      const enrolled = tx
        .select({ userId: enrollments.userId })
        .from(enrollments)
        .where(eq(enrollments.courseId, before.course.id))
        .all();

      for (const { userId } of enrolled) {
        createNotification(
          tx,
          {
            recipientUserId: userId,
            kind: NotificationKind.FirstLessonVideo,
            data: {
              lessonId: lesson.id,
              lessonTitle: lesson.title,
              courseSlug: before.course.slug,
              courseTitle: before.course.title,
            },
            subject: { type: NotificationSubjectType.Lesson, id: lesson.id },
          },
          now
        );
      }
    }

    return { lesson, gotFirstVideo, coursePublished };
  });
}
