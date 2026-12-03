import * as schema from "~/db/schema";
import { markdown } from "~/lib/text";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import {
  createCoursePermissions,
  type CourseDecisions,
} from "~/modules/permissions/course-permissions.server";
import { createLessonViewer } from "../index.server";

/**
 * A published course with one module of two lessons. The first lesson has a
 * video and a two-question quiz; the second is plain text.
 */
export function buildLessonWorld() {
  const db = createTestDb();
  const base = seedBaseData(db);
  const mod = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();
  const first = addLesson(db, mod.id, 1);
  const second = addLesson(db, mod.id, 2);
  const quiz = addQuiz(db, first.id);
  return {
    db,
    base,
    first,
    second,
    quiz,
    viewer: createLessonViewer(db),
    permissions: createCoursePermissions(db),
  };
}

export type LessonWorld = ReturnType<typeof buildLessonWorld>;

function addLesson(db: TestDb, moduleId: number, position: number) {
  return db
    .insert(schema.lessons)
    .values({
      moduleId,
      position,
      title: `Lesson ${position}`,
      content: markdown(`# Lesson ${position} body`),
      videoUrl: position === 1 ? "https://youtu.be/abc" : null,
      durationMinutes: position === 1 ? 10 : null,
    })
    .returning()
    .get();
}

function addQuestion(
  db: TestDb,
  quizId: number,
  question: { text: string; position: number; type: schema.QuestionType }
) {
  const row = db
    .insert(schema.quizQuestions)
    .values({
      quizId,
      questionText: question.text,
      questionType: question.type,
      position: question.position,
    })
    .returning()
    .get();
  const [right, wrong] = ["Right", "Wrong"].map((optionText) =>
    db
      .insert(schema.quizOptions)
      .values({
        questionId: row.id,
        optionText,
        isCorrect: optionText === "Right",
      })
      .returning()
      .get()
  );
  return { id: row.id, right: right.id, wrong: wrong.id };
}

function addQuiz(db: TestDb, lessonId: number) {
  const quiz = db
    .insert(schema.quizzes)
    .values({ lessonId, title: "Check-in", passingScore: 0.7 })
    .returning()
    .get();
  const choice = addQuestion(db, quiz.id, {
    text: "Pick one",
    position: 1,
    type: schema.QuestionType.MultipleChoice,
  });
  const trueFalse = addQuestion(db, quiz.id, {
    text: "True or false",
    position: 2,
    type: schema.QuestionType.TrueFalse,
  });
  return { id: quiz.id, choice, trueFalse };
}

export function enroll(world: LessonWorld) {
  world.db
    .insert(schema.enrollments)
    .values({ userId: world.base.user.id, courseId: world.base.course.id })
    .run();
}

export function studentDecisions(
  world: LessonWorld,
  lessonId: number
): Extract<CourseDecisions, { found: true }> {
  const decisions = world.permissions.decide(
    { id: world.base.user.id, role: "student", country: null },
    { courseId: world.base.course.id, lessonId }
  );
  if (!decisions.found) throw new Error("course not found");
  return decisions;
}
