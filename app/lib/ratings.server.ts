import { and, eq, sql } from "drizzle-orm";
import {
  courseRatings,
  courses,
  NotificationKind,
  NotificationSubjectType,
} from "~/db/schema";
import { createNotification } from "~/lib/notifications/notifications.server";
import { MAX_RATING, MIN_RATING } from "~/lib/ratings";
import type { Db } from "~/lib/refunds.server";

// ─── Rating a course ───
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention).

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
type Queryable = Db | Tx;

export type CourseRating = typeof courseRatings.$inferSelect;

/**
 * What a rating did: the first rating the course has ever had, another
 * Student's new rating, or a Student changing the rating they gave before.
 */
export type RatingOutcome = "first_rating" | "new_rating" | "changed_rating";

export type RateCourseResult = { rating: CourseRating; outcome: RatingOutcome };

export function findRating(db: Queryable, userId: number, courseId: number) {
  return db
    .select()
    .from(courseRatings)
    .where(
      and(eq(courseRatings.userId, userId), eq(courseRatings.courseId, courseId))
    )
    .get();
}

/**
 * Records a Student's star rating for a course, replacing the one they gave
 * before if there is one. The checks and the write run in one transaction.
 * The first rating a course ever gets tells its Instructor, in that
 * transaction.
 */
export function rateCourse(
  db: Db,
  userId: number,
  courseId: number,
  rating: number,
  now: Date = new Date()
): RateCourseResult {
  if (!Number.isInteger(rating) || rating < MIN_RATING || rating > MAX_RATING) {
    throw new Error(
      `Rating must be a whole number between ${MIN_RATING} and ${MAX_RATING}`
    );
  }

  return db.transaction((tx) => {
    const course = tx
      .select({
        id: courses.id,
        title: courses.title,
        instructorId: courses.instructorId,
      })
      .from(courses)
      .where(eq(courses.id, courseId))
      .get();

    if (!course) {
      throw new Error("Course not found");
    }

    const existing = findRating(tx, userId, courseId);

    if (existing) {
      const updated = tx
        .update(courseRatings)
        .set({ rating, updatedAt: now.toISOString() })
        .where(eq(courseRatings.id, existing.id))
        .returning()
        .get();
      return { rating: updated, outcome: "changed_rating" };
    }

    const earlier = tx
      .select({ count: sql<number>`count(*)` })
      .from(courseRatings)
      .where(eq(courseRatings.courseId, courseId))
      .get();

    const inserted = tx
      .insert(courseRatings)
      .values({ userId, courseId, rating })
      .returning()
      .get();

    if ((earlier?.count ?? 0) > 0) {
      return { rating: inserted, outcome: "new_rating" };
    }

    createNotification(
      tx,
      {
        recipientUserId: course.instructorId,
        kind: NotificationKind.FirstCourseRating,
        data: { courseTitle: course.title, rating },
        subject: { type: NotificationSubjectType.Course, id: course.id },
      },
      now
    );

    return { rating: inserted, outcome: "first_rating" };
  });
}
