import { eq } from "drizzle-orm";
import { courses, lessons, modules, CourseStatus } from "~/db/schema";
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
 * the same transaction as the write.
 */
export function updateLesson(
  db: Db,
  lessonId: number,
  changes: LessonChanges
): UpdateLessonResult {
  return db.transaction((tx) => {
    const before = tx
      .select({ lesson: lessons, courseStatus: courses.status })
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

    return {
      lesson,
      gotFirstVideo: !before.lesson.videoUrl && !!lesson.videoUrl,
      coursePublished: before.courseStatus === CourseStatus.Published,
    };
  });
}
