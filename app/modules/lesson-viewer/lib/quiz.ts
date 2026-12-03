import {
  quizzes,
  quizQuestions,
  quizOptions,
  quizAttempts,
  quizAnswers,
  QuestionType,
} from "~/db/schema";
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "./db";

export function getQuizByLessonId(db: Db, lessonId: number) {
  return db.select().from(quizzes).where(eq(quizzes.lessonId, lessonId)).get();
}

function getQuestions(db: Db, quizId: number) {
  return db
    .select()
    .from(quizQuestions)
    .where(eq(quizQuestions.quizId, quizId))
    .orderBy(quizQuestions.position)
    .all();
}

export function getQuizWithQuestions(db: Db, quizId: number) {
  const quiz = getQuizById(db, quizId);
  if (!quiz) return null;

  const questionsWithOptions = getQuestions(db, quizId).map((question) => {
    const options = db
      .select()
      .from(quizOptions)
      .where(eq(quizOptions.questionId, question.id))
      .all();
    return { ...question, options };
  });

  return { ...quiz, questions: questionsWithOptions };
}

export function getBestAttempt(db: Db, userId: number, quizId: number) {
  return db
    .select()
    .from(quizAttempts)
    .where(
      and(eq(quizAttempts.userId, userId), eq(quizAttempts.quizId, quizId))
    )
    .orderBy(desc(quizAttempts.score))
    .limit(1)
    .get();
}

export function calculateGrade(score: number): string {
  if (score >= 0.9) return "A";
  if (score >= 0.8) return "B";
  if (score >= 0.7) return "C";
  if (score >= 0.6) return "D";
  return "F";
}

export type QuestionResult = {
  questionId: number;
  correct: boolean;
  selectedOptionId: number | null;
  correctOptionId: number | null;
};

type Question = typeof quizQuestions.$inferSelect;

function findCorrectOptionId(db: Db, question: Question): number | null {
  if (
    question.questionType !== QuestionType.MultipleChoice &&
    question.questionType !== QuestionType.TrueFalse
  ) {
    return null;
  }
  const correctOpt = db
    .select()
    .from(quizOptions)
    .where(
      and(
        eq(quizOptions.questionId, question.id),
        eq(quizOptions.isCorrect, true)
      )
    )
    .get();
  return correctOpt ? correctOpt.id : null;
}

function gradeQuestion(
  db: Db,
  question: Question,
  selected: number | undefined
): QuestionResult {
  if (!selected) {
    return {
      questionId: question.id,
      correct: false,
      selectedOptionId: null,
      correctOptionId: null,
    };
  }
  const correctOptionId = findCorrectOptionId(db, question);
  return {
    questionId: question.id,
    correct: selected === correctOptionId,
    selectedOptionId: selected,
    correctOptionId,
  };
}

/** The attempt and its answers land together or not at all. */
function saveAttempt(
  db: Db,
  attempt: { userId: number; quizId: number; score: number; passed: boolean },
  questionResults: QuestionResult[]
) {
  return db.transaction((tx) => {
    const saved = tx.insert(quizAttempts).values(attempt).returning().get();
    for (const result of questionResults) {
      if (result.selectedOptionId === null) continue;
      tx.insert(quizAnswers)
        .values({
          attemptId: saved.id,
          questionId: result.questionId,
          selectedOptionId: result.selectedOptionId,
        })
        .run();
    }
    return saved;
  });
}

function scoreAttempt(
  db: Db,
  { userId, quizId }: { userId: number; quizId: number },
  selectedAnswers: Record<number, number>
) {
  const questionResults = getQuestions(db, quizId).map((q) =>
    gradeQuestion(db, q, selectedAnswers[q.id])
  );
  const correct = questionResults.filter((r) => r.correct).length;
  const total = questionResults.length;
  const score = total > 0 ? correct / total : 0;
  const passed = score > 0.7;
  const attempt = saveAttempt(
    db,
    { userId, quizId, score, passed },
    questionResults
  );

  return {
    attemptId: attempt.id,
    score,
    passed,
    grade: calculateGrade(score),
    totalCorrect: correct,
    totalQuestions: total,
    questionResults,
  };
}

/**
 * Grades the Student's answers, stores the attempt, and returns the result.
 * Null when the quiz is gone or the write fails.
 */
export function computeResult(
  db: Db,
  attempt: { userId: number; quizId: number },
  selectedAnswers: Record<number, number>
) {
  try {
    if (!getQuizById(db, attempt.quizId)) {
      console.error("quiz not found");
      return null;
    }
    return scoreAttempt(db, attempt, selectedAnswers);
  } catch (error) {
    console.error(error);
    return null;
  }
}

export function getQuizById(db: Db, quizId: number) {
  return db.select().from(quizzes).where(eq(quizzes.id, quizId)).get();
}
