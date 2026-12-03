import { db } from "~/db";
import type { CourseDecisions } from "~/modules/permissions/course-permissions.server";
import type { Db } from "./lib/db";
import { loadLessonPage } from "./lib/load-lesson";
import { markLessonComplete } from "./lib/progress";
import { getCommentById } from "./lib/thread";
import { computeResult, getQuizById } from "./lib/quiz";

/**
 * The data behind a Student's lesson page: what it shows, and the writes its
 * actions make to progress and quizzes. The route checks permissions first.
 * The app uses `lessonViewer`, bound to the app database; tests build their
 * own against a test database.
 */
export function createLessonViewer(database: Db) {
  return {
    /**
     * Everything the lesson page shows. A locked view (outline only) when the
     * person may not view the content. Null when the lesson or its module is
     * gone. Marks the lesson in progress for someone who can take the course.
     */
    loadLessonPage(
      decisions: Extract<CourseDecisions, { found: true }>,
      lessonId: number
    ) {
      return loadLessonPage(database, decisions, lessonId);
    },

    /** Records the lesson as completed at `now`. */
    markLessonComplete(userId: number, lessonId: number, now: Date) {
      return markLessonComplete(database, { userId, lessonId }, now);
    },

    /**
     * Grades the Student's answers (question id → option id), stores the
     * attempt, and returns the result. Null when the quiz is gone.
     */
    computeResult(
      userId: number,
      quizId: number,
      selectedAnswers: Record<number, number>
    ) {
      return computeResult(database, { userId, quizId }, selectedAnswers);
    },

    getQuizById(quizId: number) {
      return getQuizById(database, quizId);
    },

    getCommentById(commentId: number) {
      return getCommentById(database, commentId);
    },
  };
}

// Pure so a route importing this only for its loader doesn't pull the
// database into the client bundle (see `~/db`).
export const lessonViewer = /* @__PURE__ */ createLessonViewer(db);
