import { beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { CourseStatus } from "~/db/schema";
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
