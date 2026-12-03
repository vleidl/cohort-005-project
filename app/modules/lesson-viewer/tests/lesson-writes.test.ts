import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "~/db/schema";
import {
  buildLessonWorld,
  enroll,
  studentDecisions,
  type LessonWorld,
} from "./fixtures";

let world: LessonWorld;

beforeEach(() => {
  world = buildLessonWorld();
  enroll(world);
});

describe("markLessonComplete", () => {
  it("completes the lesson at the given moment", () => {
    const now = new Date("2026-03-01T10:00:00.000Z");

    const progress = world.viewer.markLessonComplete(
      world.base.user.id,
      world.second.id,
      now
    );

    expect(progress).toMatchObject({
      userId: world.base.user.id,
      lessonId: world.second.id,
      status: schema.LessonProgressStatus.Completed,
      completedAt: "2026-03-01T10:00:00.000Z",
    });
  });

  it("completes a lesson already in progress without a second record", () => {
    const first = world.viewer.markLessonComplete(
      world.base.user.id,
      world.second.id,
      new Date("2026-03-01T10:00:00.000Z")
    );

    const again = world.viewer.markLessonComplete(
      world.base.user.id,
      world.second.id,
      new Date("2026-03-02T10:00:00.000Z")
    );

    expect(again.id).toBe(first.id);
    expect(again.completedAt).toBe("2026-03-02T10:00:00.000Z");
  });
});

describe("computeResult", () => {
  function answer(answers: Record<number, number>) {
    return world.viewer.computeResult(
      world.base.user.id,
      world.quiz.id,
      answers
    );
  }

  it("passes a Student who gets every question right", () => {
    const { choice, trueFalse } = world.quiz;

    const result = answer({
      [choice.id]: choice.right,
      [trueFalse.id]: trueFalse.right,
    });

    expect(result).toMatchObject({
      score: 1,
      passed: true,
      grade: "A",
      totalCorrect: 2,
      totalQuestions: 2,
      questionResults: [
        {
          questionId: choice.id,
          correct: true,
          selectedOptionId: choice.right,
          correctOptionId: choice.right,
        },
        {
          questionId: trueFalse.id,
          correct: true,
          selectedOptionId: trueFalse.right,
          correctOptionId: trueFalse.right,
        },
      ],
    });
  });

  it("fails half right, and counts an unanswered question as wrong", () => {
    const { choice, trueFalse } = world.quiz;

    const result = answer({ [choice.id]: choice.wrong });

    expect(result).toMatchObject({
      score: 0,
      passed: false,
      grade: "F",
      totalCorrect: 0,
      questionResults: [
        {
          questionId: choice.id,
          correct: false,
          selectedOptionId: choice.wrong,
          correctOptionId: choice.right,
        },
        {
          questionId: trueFalse.id,
          correct: false,
          selectedOptionId: null,
          correctOptionId: null,
        },
      ],
    });
    const half = answer({ [choice.id]: choice.right });
    expect(half).toMatchObject({ score: 0.5, passed: false, grade: "F" });
  });

  it("shows the best attempt on the lesson page afterwards", async () => {
    const { choice, trueFalse } = world.quiz;
    answer({ [choice.id]: choice.right });
    answer({ [choice.id]: choice.right, [trueFalse.id]: trueFalse.right });

    const page = await world.viewer.loadLessonPage(
      studentDecisions(world, world.first.id),
      world.first.id
    );

    expect(page).toMatchObject({ bestAttempt: { score: 1, passed: true } });
  });

  it("scores a quiz with no questions as zero, not as NaN", () => {
    const empty = world.db
      .insert(schema.quizzes)
      .values({ lessonId: world.second.id, title: "Empty", passingScore: 0.7 })
      .returning()
      .get();

    const result = world.viewer.computeResult(world.base.user.id, empty.id, {});

    expect(result).toMatchObject({
      score: 0,
      passed: false,
      totalQuestions: 0,
    });
  });

  it("is null for a quiz that does not exist", () => {
    const result = world.viewer.computeResult(world.base.user.id, 9999, {});

    expect(result).toBeNull();
  });
});
