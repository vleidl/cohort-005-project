import { and, asc, desc, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import {
  courses,
  CourseStatus,
  enrollments,
  LessonProgressStatus,
  lessonProgress,
  lessons,
  modules,
  notifications,
  NotificationKind,
  NotificationSubjectType,
  nudgesSent,
  purchases,
  refunds,
  RefundStatus,
  UserRole,
  users,
  videoWatchEvents,
} from "~/db/schema";
import type { Db, Queryable } from "~/db/types";
import {
  createNotification,
  type NewNotification,
} from "./notifications.server";
import { isTopicOn } from "./preferences.server";

// ─── Nudges ───
// The time-based Notifications for Students, sent by the sweep. Which Nudges
// are due is worked out from database state at `now` alone, and every one sent
// is recorded in `nudges_sent`, so running the sweep twice sends nothing twice
// and a missed run is caught up by the next one. See GLOSSARY.md (Nudge).
//
// Watched time is any recorded watch event past the start of a video; a
// lesson with Watched time counts as watched, completed or not.

const DAY = 24 * 60 * 60 * 1000;

/** Days after an Enrollment begins with no Watched time before Not started. */
export const NOT_STARTED_AFTER_DAYS = 3;
/** Days with nothing watched on a started course before Stalled. */
export const STALLED_AFTER_DAYS = 7;
/** At most one Nudge per Student in any this many days. */
export const NUDGE_CAP_DAYS = 7;

type CourseLesson = { id: number; hasVideo: boolean };

type DueNudge = {
  courseId: number;
  lullStartedAt: string;
  /** When the Student last watched the course; null if never. */
  lastWatchedAt: string | null;
  enrolledAt: string;
  notification:
    | NewNotification<NotificationKind.NudgeNotStarted>
    | NewNotification<NotificationKind.NudgeStalled>;
};

function daysBefore(now: Date, days: number): string {
  return new Date(now.getTime() - days * DAY).toISOString();
}

/** A course's lessons in the order Students take them. */
function courseLessons(db: Queryable, courseId: number): CourseLesson[] {
  return db
    .select({ id: lessons.id, videoUrl: lessons.videoUrl })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(modules.courseId, courseId))
    .orderBy(asc(modules.position), asc(lessons.position), asc(lessons.id))
    .all()
    .map((row) => ({ id: row.id, hasVideo: Boolean(row.videoUrl) }));
}

/** When the Student last recorded Watched time on any of these lessons. */
function lastWatchedAt(
  db: Queryable,
  userId: number,
  lessonIds: number[]
): string | null {
  if (lessonIds.length === 0) return null;
  const row = db
    .select({ at: sql<string | null>`max(${videoWatchEvents.createdAt})` })
    .from(videoWatchEvents)
    .where(
      and(
        eq(videoWatchEvents.userId, userId),
        inArray(videoWatchEvents.lessonId, lessonIds),
        gt(videoWatchEvents.positionSeconds, 0)
      )
    )
    .get();
  return row?.at ?? null;
}

/** The lessons the Student has recorded Watched time on. */
function watchedLessonIds(
  db: Queryable,
  userId: number,
  lessonIds: number[]
): Set<number> {
  if (lessonIds.length === 0) return new Set();
  return new Set(
    db
      .selectDistinct({ lessonId: videoWatchEvents.lessonId })
      .from(videoWatchEvents)
      .where(
        and(
          eq(videoWatchEvents.userId, userId),
          inArray(videoWatchEvents.lessonId, lessonIds),
          gt(videoWatchEvents.positionSeconds, 0)
        )
      )
      .all()
      .map((row) => row.lessonId)
  );
}

function completedLessonIds(
  db: Queryable,
  userId: number,
  lessonIds: number[]
): Set<number> {
  if (lessonIds.length === 0) return new Set();
  return new Set(
    db
      .select({ lessonId: lessonProgress.lessonId })
      .from(lessonProgress)
      .where(
        and(
          eq(lessonProgress.userId, userId),
          eq(lessonProgress.status, LessonProgressStatus.Completed),
          inArray(lessonProgress.lessonId, lessonIds)
        )
      )
      .all()
      .map((row) => row.lessonId)
  );
}

/**
 * Whether the Student has an Open Refund Request on their Purchase of the
 * course. Nudging them could push them past the Watch Limit while it waits.
 */
function hasOpenRefundRequest(
  db: Queryable,
  userId: number,
  courseId: number
): boolean {
  const row = db
    .select({ id: refunds.id })
    .from(refunds)
    .innerJoin(purchases, eq(refunds.purchaseId, purchases.id))
    .where(
      and(
        eq(purchases.userId, userId),
        eq(purchases.courseId, courseId),
        eq(refunds.status, RefundStatus.Open)
      )
    )
    .get();
  return row !== undefined;
}

function alreadySent(
  db: Queryable,
  userId: number,
  courseId: number,
  kind: NotificationKind,
  lullStartedAt: string
): boolean {
  const row = db
    .select({ id: nudgesSent.id })
    .from(nudgesSent)
    .where(
      and(
        eq(nudgesSent.userId, userId),
        eq(nudgesSent.courseId, courseId),
        eq(nudgesSent.kind, kind),
        eq(nudgesSent.lullStartedAt, lullStartedAt)
      )
    )
    .get();
  return row !== undefined;
}

/** Whether the Student was sent a Nudge within the last NUDGE_CAP_DAYS. */
function isCapped(db: Queryable, userId: number, now: Date): boolean {
  const latest = db
    .select({ sentAt: nudgesSent.sentAt })
    .from(nudgesSent)
    .where(eq(nudgesSent.userId, userId))
    .orderBy(desc(nudgesSent.sentAt))
    .get();
  return latest !== undefined && latest.sentAt > daysBefore(now, NUDGE_CAP_DAYS);
}

/** The Nudges due to one Student at `now`, ignoring the cap. */
function dueNudgesFor(db: Queryable, userId: number, now: Date): DueNudge[] {
  const enrolled = db
    .select({
      courseId: courses.id,
      courseTitle: courses.title,
      courseSlug: courses.slug,
      enrolledAt: enrollments.enrolledAt,
    })
    .from(enrollments)
    .innerJoin(courses, eq(enrollments.courseId, courses.id))
    .where(
      and(
        eq(enrollments.userId, userId),
        isNull(enrollments.completedAt),
        eq(courses.status, CourseStatus.Published)
      )
    )
    .all();

  const due: DueNudge[] = [];
  for (const course of enrolled) {
    const lessonList = courseLessons(db, course.courseId);
    const lessonIds = lessonList.map((lesson) => lesson.id);
    const completed = completedLessonIds(db, userId, lessonIds);
    const notCompleted = lessonList.filter((lesson) => !completed.has(lesson.id));
    const watched = watchedLessonIds(db, userId, lessonIds);
    const unwatchedWithVideo = lessonList.filter(
      (lesson) => lesson.hasVideo && !watched.has(lesson.id)
    );

    // Every lesson the Student hasn't watched has no video: nothing to ask for.
    if (unwatchedWithVideo.length === 0) continue;
    if (hasOpenRefundRequest(db, userId, course.courseId)) continue;

    const watchedAt = lastWatchedAt(db, userId, lessonIds);
    const common = {
      courseId: course.courseId,
      lastWatchedAt: watchedAt,
      enrolledAt: course.enrolledAt,
    };
    const recipient = {
      recipientUserId: userId,
      subject: { type: NotificationSubjectType.Course, id: course.courseId },
    };

    if (watchedAt === null) {
      if (course.enrolledAt > daysBefore(now, NOT_STARTED_AFTER_DAYS)) continue;
      const firstWithVideo = lessonList.find((lesson) => lesson.hasVideo);
      if (!firstWithVideo) continue;
      due.push({
        ...common,
        lullStartedAt: course.enrolledAt,
        notification: {
          ...recipient,
          kind: NotificationKind.NudgeNotStarted,
          data: {
            courseTitle: course.courseTitle,
            courseSlug: course.courseSlug,
            lessonId: firstWithVideo.id,
          },
        },
      });
      continue;
    }

    if (watchedAt > daysBefore(now, STALLED_AFTER_DAYS)) continue;
    // The next lesson they haven't completed; if they have completed every
    // lesson without Finishing, the first one they haven't watched.
    const next = notCompleted[0] ?? unwatchedWithVideo[0];
    due.push({
      ...common,
      lullStartedAt: watchedAt,
      notification: {
        ...recipient,
        kind: NotificationKind.NudgeStalled,
        data: {
          courseTitle: course.courseTitle,
          courseSlug: course.courseSlug,
          lessonId: next.id,
          percentComplete: Math.floor(
            (completed.size / lessonList.length) * 100
          ),
        },
      },
    });
  }

  return due.filter(
    (nudge) =>
      !alreadySent(
        db,
        userId,
        nudge.courseId,
        nudge.notification.kind,
        nudge.lullStartedAt
      )
  );
}

/**
 * Most recently watched first; courses never watched after every watched
 * one, the most recent Enrollment first.
 */
function byMostRecentlyWatched(a: DueNudge, b: DueNudge): number {
  if (a.lastWatchedAt !== b.lastWatchedAt) {
    if (a.lastWatchedAt === null) return 1;
    if (b.lastWatchedAt === null) return -1;
    return a.lastWatchedAt < b.lastWatchedAt ? 1 : -1;
  }
  if (a.enrolledAt !== b.enrolledAt) return a.enrolledAt < b.enrolledAt ? 1 : -1;
  return a.courseId - b.courseId;
}

function sendNudge(db: Db, nudge: DueNudge, now: Date): boolean {
  return db.transaction((tx) => {
    const recorded = tx
      .insert(nudgesSent)
      .values({
        userId: nudge.notification.recipientUserId,
        courseId: nudge.courseId,
        kind: nudge.notification.kind,
        lullStartedAt: nudge.lullStartedAt,
        sentAt: now.toISOString(),
      })
      .onConflictDoNothing()
      .returning({ id: nudgesSent.id })
      .get();
    // An overlapping sweep sent it first.
    if (!recorded) return false;

    createNotification(tx, nudge.notification, now);
    return true;
  });
}

/**
 * Sends every Nudge due at `now`: at most one per Student, the course they
 * watched most recently winning. The others stay due for a later sweep.
 * Returns how many were sent.
 */
export function sendDueNudges(db: Db, now: Date): number {
  const students = db
    .selectDistinct({ id: users.id })
    .from(users)
    .innerJoin(enrollments, eq(enrollments.userId, users.id))
    .where(eq(users.role, UserRole.Student))
    .all();

  let sent = 0;
  for (const student of students) {
    if (!isTopicOn(db, student.id, "nudges")) continue;
    if (isCapped(db, student.id, now)) continue;

    const [winner] = dueNudgesFor(db, student.id, now).sort(byMostRecentlyWatched);
    if (winner && sendNudge(db, winner, now)) sent++;
  }
  return sent;
}

const NUDGE_KINDS = [NotificationKind.NudgeNotStarted, NotificationKind.NudgeStalled];

/**
 * Marks a Student's unread Nudges about the course a lesson is in read: they
 * have just recorded Watched time on it, which is what the Nudge asked for.
 */
export function markNudgesReadOnWatching(
  db: Queryable,
  userId: number,
  lessonId: number,
  now: Date
): void {
  const course = db
    .select({ id: modules.courseId })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(lessons.id, lessonId))
    .get();
  if (!course) return;

  db.update(notifications)
    .set({ readAt: now.toISOString() })
    .where(
      and(
        eq(notifications.recipientUserId, userId),
        inArray(notifications.kind, NUDGE_KINDS),
        eq(notifications.subjectType, NotificationSubjectType.Course),
        eq(notifications.subjectId, course.id),
        isNull(notifications.readAt)
      )
    )
    .run();
}
