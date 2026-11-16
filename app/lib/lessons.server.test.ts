import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { CourseStatus, LessonProgressStatus, UserRole } from "~/db/schema";
import {
  countUnread,
  listUnread,
} from "~/lib/notifications/notifications.server";
import { updateLesson } from "./lessons.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let moduleId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  moduleId = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get().id;
});

function addLesson(videoUrl: string | null = null) {
  return db
    .insert(schema.lessons)
    .values({ moduleId, title: "Lesson 1", position: 1, videoUrl })
    .returning()
    .get();
}

function setCourseStatus(status: CourseStatus) {
  db.update(schema.courses)
    .set({ status })
    .where(eq(schema.courses.id, base.course.id))
    .run();
}

describe("updateLesson", () => {
  it("reports a first video when a lesson without one gets one", () => {
    const lesson = addLesson();

    const result = updateLesson(db, lesson.id, {
      videoUrl: "https://youtu.be/first",
    });

    expect(result.lesson.videoUrl).toBe("https://youtu.be/first");
    expect(result.gotFirstVideo).toBe(true);
    expect(result.coursePublished).toBe(true);
  });

  it("doesn't report a first video when the lesson already had one", () => {
    const lesson = addLesson("https://youtu.be/old");

    const result = updateLesson(db, lesson.id, {
      videoUrl: "https://youtu.be/new",
    });

    expect(result.lesson.videoUrl).toBe("https://youtu.be/new");
    expect(result.gotFirstVideo).toBe(false);
  });

  it("doesn't report a first video when the update leaves the video alone", () => {
    const lesson = addLesson();

    const result = updateLesson(db, lesson.id, { content: "Some notes" });

    expect(result.lesson.content).toBe("Some notes");
    expect(result.gotFirstVideo).toBe(false);
  });

  it("reports that the course isn't Published", () => {
    setCourseStatus(CourseStatus.Draft);
    const lesson = addLesson();

    const result = updateLesson(db, lesson.id, {
      videoUrl: "https://youtu.be/first",
    });

    expect(result.gotFirstVideo).toBe(true);
    expect(result.coursePublished).toBe(false);
  });

  it("keeps fields the update doesn't mention", () => {
    const lesson = addLesson("https://youtu.be/old");

    const result = updateLesson(db, lesson.id, { durationMinutes: 12 });

    expect(result.lesson.videoUrl).toBe("https://youtu.be/old");
    expect(result.lesson.durationMinutes).toBe(12);
  });

  it("refuses a lesson that doesn't exist", () => {
    expect(() => updateLesson(db, 9999, { content: "x" })).toThrow(
      "Lesson not found"
    );
  });
});

describe("telling Students about a lesson's first video", () => {
  const NOW = new Date("2026-03-01T12:00:00.000Z");

  function addStudent(name: string) {
    return db
      .insert(schema.users)
      .values({
        name,
        email: `${name.toLowerCase()}@example.com`,
        role: UserRole.Student,
      })
      .returning()
      .get();
  }

  function enrol(userId: number) {
    db.insert(schema.enrollments)
      .values({ userId, courseId: base.course.id })
      .run();
  }

  function plainText(notification: { text: { text: string }[] }) {
    return notification.text.map((segment) => segment.text).join("");
  }

  it("tells every enrolled Student, linking to the lesson", () => {
    const robin = addStudent("Robin");
    enrol(base.user.id);
    enrol(robin.id);
    const lesson = addLesson();

    updateLesson(db, lesson.id, { videoUrl: "https://youtu.be/first" }, NOW);

    for (const student of [base.user, robin]) {
      const [notification, ...rest] = listUnread(db, student.id);
      expect(rest).toEqual([]);
      expect(plainText(notification)).toBe(
        "Lesson 1 in Test Course now has a video"
      );
      expect(notification).toMatchObject({
        important: false,
        actionLabel: "Watch",
        link: `/courses/test-course/lessons/${lesson.id}`,
        createdAt: NOW.toISOString(),
      });
    }
    expect(countUnread(db, base.instructor.id)).toBe(0);
  });

  it("doesn't tell a Lapsed Student", () => {
    const lesson = addLesson();
    db.insert(schema.lessonProgress)
      .values({
        userId: base.user.id,
        lessonId: lesson.id,
        status: LessonProgressStatus.InProgress,
      })
      .run();

    updateLesson(db, lesson.id, { videoUrl: "https://youtu.be/first" }, NOW);

    expect(countUnread(db, base.user.id)).toBe(0);
  });

  it("tells nobody when a video is replaced", () => {
    enrol(base.user.id);
    const lesson = addLesson("https://youtu.be/old");

    updateLesson(db, lesson.id, { videoUrl: "https://youtu.be/new" }, NOW);

    expect(countUnread(db, base.user.id)).toBe(0);
  });

  it("tells nobody when the update leaves the video alone", () => {
    enrol(base.user.id);
    const lesson = addLesson();

    updateLesson(db, lesson.id, { content: "Some notes" }, NOW);

    expect(countUnread(db, base.user.id)).toBe(0);
  });

  it("tells nobody when the course is a Draft", () => {
    setCourseStatus(CourseStatus.Draft);
    enrol(base.user.id);
    const lesson = addLesson();

    updateLesson(db, lesson.id, { videoUrl: "https://youtu.be/first" }, NOW);

    expect(countUnread(db, base.user.id)).toBe(0);
  });
});
