import type { Db } from "./db";
import {
  getBestAttempt,
  getQuizByLessonId,
  getQuizWithQuestions,
} from "./quiz";

export type LessonQuiz = {
  id: number;
  title: string;
  passingScore: number;
  questions: Array<{
    id: number;
    questionText: string;
    questionType: string;
    position: number;
    options: Array<{ id: number; optionText: string }>;
  }>;
};

/** The quiz without its answers, so they never reach the client. */
function quizForStudent(db: Db, quizId: number): LessonQuiz | null {
  const quizData = getQuizWithQuestions(db, quizId);
  if (!quizData) return null;
  return {
    id: quizData.id,
    title: quizData.title,
    passingScore: quizData.passingScore,
    questions: quizData.questions.map((q) => ({
      id: q.id,
      questionText: q.questionText,
      questionType: q.questionType,
      position: q.position,
      options: q.options.map((o) => ({ id: o.id, optionText: o.optionText })),
    })),
  };
}

/** The lesson's quiz, if it has one, and the Student's best attempt at it. */
export function loadQuiz(db: Db, lessonId: number, userId: number | null) {
  const quizRecord = getQuizByLessonId(db, lessonId);
  if (!quizRecord) return { quiz: null, bestAttempt: null };

  const best = userId ? getBestAttempt(db, userId, quizRecord.id) : undefined;
  const bestAttempt: { score: number; passed: boolean } | null = best
    ? { score: best.score, passed: best.passed }
    : null;
  return { quiz: quizForStudent(db, quizRecord.id), bestAttempt };
}
