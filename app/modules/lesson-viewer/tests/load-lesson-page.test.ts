import { beforeEach, describe, expect, it } from "vitest";
import { LessonProgressStatus } from "~/db/schema";
import {
  buildLessonWorld,
  enroll,
  studentDecisions,
  type LessonWorld,
} from "./fixtures";

let world: LessonWorld;

beforeEach(() => {
  world = buildLessonWorld();
});

describe("loadLessonPage", () => {
  it("shows a Student who is not enrolled the outline, never the body", async () => {
    const page = await world.viewer.loadLessonPage(
      studentDecisions(world, world.first.id),
      world.first.id
    );

    expect(page).toEqual({
      view: "locked",
      course: {
        id: world.base.course.id,
        title: "Test Course",
        slug: "test-course",
      },
      curriculum: [
        {
          id: world.first.moduleId,
          title: "Basics",
          lessons: [
            { id: world.first.id, title: "Lesson 1" },
            { id: world.second.id, title: "Lesson 2" },
          ],
        },
      ],
      module: { id: world.first.moduleId, title: "Basics" },
      lesson: { id: world.first.id, title: "Lesson 1" },
      enrolled: false,
      lockedReason: { kind: "not-enrolled" },
    });
  });

  it("gives an enrolled Student the lesson, its neighbours and the quiz without answers", async () => {
    enroll(world);

    const page = await world.viewer.loadLessonPage(
      studentDecisions(world, world.first.id),
      world.first.id
    );

    expect(page).toMatchObject({
      view: "full",
      enrolled: true,
      currentUserId: world.base.user.id,
      contentHtml: expect.stringContaining("Lesson 1 body"),
      prevLesson: null,
      nextLesson: { id: world.second.id, title: "Lesson 2" },
      bestAttempt: null,
      comments: [],
      bookmarked: false,
      note: null,
      canModerate: false,
      instructorName: "Test Instructor",
    });
    if (page?.view !== "full") throw new Error("expected the full view");
    expect(page.quiz?.questions[0].options).toEqual([
      { id: world.quiz.choice.right, optionText: "Right" },
      { id: world.quiz.choice.wrong, optionText: "Wrong" },
    ]);
  });

  it("marks the lesson in progress when an enrolled Student opens it", async () => {
    enroll(world);
    const decisions = studentDecisions(world, world.first.id);

    const page = await world.viewer.loadLessonPage(decisions, world.first.id);

    expect(page).toMatchObject({
      lessonStatus: LessonProgressStatus.InProgress,
      lessonProgressMap: { [world.first.id]: LessonProgressStatus.InProgress },
    });
  });

  it("keeps a completed lesson completed when the Student opens it again", async () => {
    enroll(world);
    const now = new Date("2026-03-01T10:00:00.000Z");
    world.viewer.markLessonComplete(world.base.user.id, world.first.id, now);

    const page = await world.viewer.loadLessonPage(
      studentDecisions(world, world.first.id),
      world.first.id
    );

    expect(page).toMatchObject({
      lessonStatus: LessonProgressStatus.Completed,
      lessonProgressMap: { [world.first.id]: LessonProgressStatus.Completed },
    });
  });

  it("is null when the lesson does not exist", async () => {
    const page = await world.viewer.loadLessonPage(
      studentDecisions(world, world.first.id),
      9999
    );

    expect(page).toBeNull();
  });
});
