import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { NotificationKind } from "~/db/schema";
import type { Email, MailTransport } from "~/lib/mailer.server";
import { recordWatchEvent } from "~/lib/video-watching.server";
import { listNotifications } from "./notifications.server";
import { followOffLink, offLinkUrl } from "./off-links.server";
import { setTopic } from "./preferences.server";
import { runSweep } from "./sweep.server";

type TestDb = ReturnType<typeof createTestDb>;

const DAY = 24 * 60 * 60 * 1000;
const ENROLLED_AT = new Date("2026-10-01T09:00:00Z");

function daysAfterEnrolling(days: number) {
  return new Date(ENROLLED_AT.getTime() + days * DAY);
}

const transport: MailTransport = {
  async send() {
    return { messageId: null };
  },
};

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

/** Adds a module of lessons to a course; a lesson with `video: true` has one. */
function addLessons(courseId: number, lessons: { title: string; video: boolean }[]) {
  const mod = db
    .insert(schema.modules)
    .values({ courseId, title: "Module", position: 1 })
    .returning()
    .get();
  return lessons.map(
    (lesson, i) =>
      db
        .insert(schema.lessons)
        .values({
          moduleId: mod.id,
          title: lesson.title,
          videoUrl: lesson.video ? `https://video.example/${i}` : null,
          position: i + 1,
        })
        .returning()
        .get().id
  );
}

function enrol(userId: number, courseId: number, at = ENROLLED_AT) {
  db.insert(schema.enrollments)
    .values({ userId, courseId, enrolledAt: at.toISOString() })
    .run();
}

function nudgesOf(userId: number) {
  return listNotifications(db, userId, "all").filter((n) => n.nudge);
}

describe("the Not started Nudge", () => {
  it("nudges a Student who hasn't watched anything 3 days after enrolling, linking to the first lesson with a video", async () => {
    const [, withVideo] = addLessons(base.course.id, [
      { title: "Welcome", video: false },
      { title: "Setup", video: true },
    ]);
    enrol(base.user.id, base.course.id);

    await runSweep(db, daysAfterEnrolling(3), transport);

    const [nudge] = nudgesOf(base.user.id);
    expect(nudge.kind).toBe(NotificationKind.NudgeNotStarted);
    expect(nudge.text).toEqual([
      { text: "You haven't started " },
      { text: "Test Course", bold: true },
      { text: " yet" },
    ]);
    expect(nudge.actionLabel).toBe("Start");
    expect(nudge.link).toBe(`/courses/test-course/lessons/${withVideo}`);
  });
});

function watch(userId: number, lessonId: number, at: Date, positionSeconds = 30) {
  db.insert(schema.videoWatchEvents)
    .values({
      userId,
      lessonId,
      eventType: "progress",
      positionSeconds,
      createdAt: at.toISOString(),
    })
    .run();
}

function complete(userId: number, lessonId: number) {
  db.insert(schema.lessonProgress)
    .values({
      userId,
      lessonId,
      status: schema.LessonProgressStatus.Completed,
      completedAt: ENROLLED_AT.toISOString(),
    })
    .run();
}

function addCourse(title: string, slug: string) {
  return db
    .insert(schema.courses)
    .values({
      title,
      slug,
      description: title,
      salesCopy: `## ${title}`,
      instructorId: base.instructor.id,
      categoryId: base.category.id,
      status: schema.CourseStatus.Published,
    })
    .returning()
    .get();
}

const ONE_MINUTE = 60_000;

describe("the Not started Nudge's timing", () => {
  it("waits until 3 days after the Enrollment began", async () => {
    addLessons(base.course.id, [{ title: "Setup", video: true }]);
    enrol(base.user.id, base.course.id);

    await runSweep(
      db,
      new Date(daysAfterEnrolling(3).getTime() - ONE_MINUTE),
      transport
    );

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });

  it("is sent once per Enrollment, however many sweeps run", async () => {
    addLessons(base.course.id, [{ title: "Setup", video: true }]);
    enrol(base.user.id, base.course.id);

    await runSweep(db, daysAfterEnrolling(3), transport);
    await runSweep(db, daysAfterEnrolling(3), transport);
    await runSweep(db, daysAfterEnrolling(30), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(1);
  });

  it("is caught up by the next sweep after a missed run", async () => {
    addLessons(base.course.id, [{ title: "Setup", video: true }]);
    enrol(base.user.id, base.course.id);

    await runSweep(db, daysAfterEnrolling(9), transport);

    expect(nudgesOf(base.user.id).map((n) => n.kind)).toEqual([
      NotificationKind.NudgeNotStarted,
    ]);
  });

  it("is not sent once the Student has watched something", async () => {
    const [lesson] = addLessons(base.course.id, [
      { title: "Setup", video: true },
    ]);
    enrol(base.user.id, base.course.id);
    watch(base.user.id, lesson, daysAfterEnrolling(1));

    await runSweep(db, daysAfterEnrolling(3), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });
});

describe("the Stalled Nudge", () => {
  it("nudges a Student who hasn't watched a started course for 7 days, linking to the next lesson they haven't completed", async () => {
    const [first, second, third] = addLessons(base.course.id, [
      { title: "One", video: true },
      { title: "Two", video: true },
      { title: "Three", video: true },
      { title: "Four", video: true },
    ]);
    enrol(base.user.id, base.course.id);
    complete(base.user.id, first);
    complete(base.user.id, third);
    watch(base.user.id, third, daysAfterEnrolling(1));

    await runSweep(db, daysAfterEnrolling(8), transport);

    const [nudge] = nudgesOf(base.user.id);
    expect(nudge.kind).toBe(NotificationKind.NudgeStalled);
    expect(nudge.text).toEqual([
      { text: "You haven't watched " },
      { text: "Test Course", bold: true },
      { text: " for a week" },
    ]);
    expect(nudge.actionLabel).toBe("Resume");
    expect(nudge.link).toBe(`/courses/test-course/lessons/${second}`);
    expect(nudge.emailExtraLine).toBe("You're 50% of the way through.");
  });

  it("waits until 7 days after the last watch", async () => {
    const [lesson] = addLessons(base.course.id, [{ title: "One", video: true }]);
    enrol(base.user.id, base.course.id);
    watch(base.user.id, lesson, daysAfterEnrolling(1));
    watch(base.user.id, lesson, daysAfterEnrolling(4));

    await runSweep(db, daysAfterEnrolling(10), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });

  it("is sent once per lull, and again only after watching and another quiet week", async () => {
    const [lesson] = addLessons(base.course.id, [
      { title: "One", video: true },
      { title: "Two", video: true },
    ]);
    enrol(base.user.id, base.course.id);
    watch(base.user.id, lesson, daysAfterEnrolling(1));

    await runSweep(db, daysAfterEnrolling(8), transport);
    await runSweep(db, daysAfterEnrolling(8), transport);
    await runSweep(db, daysAfterEnrolling(20), transport);
    expect(nudgesOf(base.user.id)).toHaveLength(1);

    watch(base.user.id, lesson, daysAfterEnrolling(21));
    await runSweep(db, daysAfterEnrolling(27), transport);
    expect(nudgesOf(base.user.id)).toHaveLength(1);

    await runSweep(db, daysAfterEnrolling(28), transport);
    expect(nudgesOf(base.user.id)).toHaveLength(2);
  });
});

describe("courses that are never nudged about", () => {
  it("skips a Finished Enrollment", async () => {
    addLessons(base.course.id, [{ title: "One", video: true }]);
    db.insert(schema.enrollments)
      .values({
        userId: base.user.id,
        courseId: base.course.id,
        enrolledAt: ENROLLED_AT.toISOString(),
        completedAt: daysAfterEnrolling(1).toISOString(),
      })
      .run();

    await runSweep(db, daysAfterEnrolling(10), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });

  it.each([schema.CourseStatus.Archived, schema.CourseStatus.Draft])(
    "skips a course that is %s",
    async (status) => {
      addLessons(base.course.id, [{ title: "One", video: true }]);
      enrol(base.user.id, base.course.id);
      db.update(schema.courses).set({ status }).run();

      await runSweep(db, daysAfterEnrolling(10), transport);

      expect(nudgesOf(base.user.id)).toHaveLength(0);
    }
  );

  it("skips a course with no video in any lesson the Student hasn't watched", async () => {
    const [first] = addLessons(base.course.id, [
      { title: "One", video: true },
      { title: "Two", video: false },
    ]);
    enrol(base.user.id, base.course.id);
    complete(base.user.id, first);
    watch(base.user.id, first, daysAfterEnrolling(1));

    await runSweep(db, daysAfterEnrolling(10), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });

  it("counts a lesson with Watched time as watched, even if it isn't completed", async () => {
    const [first] = addLessons(base.course.id, [
      { title: "One", video: true },
      { title: "Two", video: false },
    ]);
    enrol(base.user.id, base.course.id);
    watch(base.user.id, first, daysAfterEnrolling(1));

    await runSweep(db, daysAfterEnrolling(10), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });

  it("still nudges about a lesson with a video the Student completed without watching", async () => {
    const [first] = addLessons(base.course.id, [
      { title: "One", video: true },
      { title: "Two", video: false },
    ]);
    enrol(base.user.id, base.course.id);
    complete(base.user.id, first);

    await runSweep(db, daysAfterEnrolling(3), transport);

    expect(nudgesOf(base.user.id).map((n) => n.kind)).toEqual([
      NotificationKind.NudgeNotStarted,
    ]);
  });

  it("skips a course with no videos at all", async () => {
    addLessons(base.course.id, [{ title: "One", video: false }]);
    enrol(base.user.id, base.course.id);

    await runSweep(db, daysAfterEnrolling(10), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });

  it("skips a course with an Open Refund Request on the Student's Purchase", async () => {
    addLessons(base.course.id, [{ title: "One", video: true }]);
    enrol(base.user.id, base.course.id);
    const purchase = db
      .insert(schema.purchases)
      .values({
        userId: base.user.id,
        courseId: base.course.id,
        amountPaid: 4900,
      })
      .returning()
      .get();
    db.insert(schema.refunds)
      .values({ purchaseId: purchase.id, reason: "Not for me" })
      .run();

    await runSweep(db, daysAfterEnrolling(10), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });
});

describe("the Nudge cap", () => {
  it("sends at most one Nudge per Student in any 7 days, the most recently watched course first", async () => {
    const [lessonA] = addLessons(base.course.id, [
      { title: "A", video: true },
      { title: "A2", video: true },
    ]);
    const other = addCourse("Other Course", "other-course");
    const [lessonB] = addLessons(other.id, [
      { title: "B", video: true },
      { title: "B2", video: true },
    ]);
    enrol(base.user.id, base.course.id);
    enrol(base.user.id, other.id);
    watch(base.user.id, lessonA, daysAfterEnrolling(1));
    watch(base.user.id, lessonB, daysAfterEnrolling(2));

    await runSweep(db, daysAfterEnrolling(9), transport);
    expect(nudgesOf(base.user.id).map((n) => n.link)).toEqual([
      `/courses/other-course/lessons/${lessonB}`,
    ]);

    await runSweep(
      db,
      new Date(daysAfterEnrolling(16).getTime() - ONE_MINUTE),
      transport
    );
    expect(nudgesOf(base.user.id)).toHaveLength(1);

    // The first course is still stalled, so it gets its turn.
    await runSweep(db, daysAfterEnrolling(16), transport);
    expect(nudgesOf(base.user.id).map((n) => n.link)).toEqual([
      `/courses/test-course/lessons/${lessonA}`,
      `/courses/other-course/lessons/${lessonB}`,
    ]);
  });

  it("prefers a course the Student has watched over one they haven't started", async () => {
    const [lessonA] = addLessons(base.course.id, [
      { title: "A", video: true },
      { title: "A2", video: true },
    ]);
    const other = addCourse("Other Course", "other-course");
    addLessons(other.id, [{ title: "B", video: true }]);
    enrol(base.user.id, base.course.id);
    enrol(base.user.id, other.id, daysAfterEnrolling(1));
    watch(base.user.id, lessonA, daysAfterEnrolling(1));

    await runSweep(db, daysAfterEnrolling(9), transport);

    expect(nudgesOf(base.user.id).map((n) => n.kind)).toEqual([
      NotificationKind.NudgeStalled,
    ]);
  });
});

describe("the Nudges switch", () => {
  const SECRET = "test-off-link-secret";

  function capturingTransport(sent: Email[]): MailTransport {
    return {
      async send(email) {
        sent.push(email);
        return { messageId: null };
      },
    };
  }

  it("emails a Nudge while it is on", async () => {
    addLessons(base.course.id, [{ title: "One", video: true }]);
    enrol(base.user.id, base.course.id);
    const sent: Email[] = [];

    await runSweep(db, daysAfterEnrolling(3), capturingTransport(sent));

    expect(sent.map((email) => email.subject)).toEqual([
      "You haven't started Test Course yet",
    ]);
  });

  it("stops Nudges in both Channels once its off-link is followed", async () => {
    addLessons(base.course.id, [{ title: "One", video: true }]);
    enrol(base.user.id, base.course.id);
    const offLink = offLinkUrl(base.user.id, "nudges", "https://cadence.dev", SECRET);
    expect(offLink).not.toBeNull();
    followOffLink(db, new URL(offLink ?? "").searchParams, SECRET);
    const sent: Email[] = [];

    await runSweep(db, daysAfterEnrolling(3), capturingTransport(sent));

    expect(nudgesOf(base.user.id)).toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("stops new Nudges in the app when switched off", async () => {
    addLessons(base.course.id, [{ title: "One", video: true }]);
    enrol(base.user.id, base.course.id);
    setTopic(db, base.user.id, "nudges", false);

    await runSweep(db, daysAfterEnrolling(10), transport);

    expect(nudgesOf(base.user.id)).toHaveLength(0);
  });
});

describe("watching after a Nudge", () => {
  it("marks the Student's unread Nudges about that course read", async () => {
    const [lesson] = addLessons(base.course.id, [{ title: "One", video: true }]);
    enrol(base.user.id, base.course.id);
    await runSweep(db, daysAfterEnrolling(3), transport);

    recordWatchEvent(
      db,
      {
        userId: base.user.id,
        lessonId: lesson,
        eventType: "progress",
        positionSeconds: 5,
      },
      daysAfterEnrolling(4)
    );

    expect(nudgesOf(base.user.id).map((n) => n.readAt)).toEqual([
      daysAfterEnrolling(4).toISOString(),
    ]);
  });
});
