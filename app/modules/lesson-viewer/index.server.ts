/**
 * The data behind a Student's lesson page: what it shows, and the writes its
 * actions make to progress and quizzes. The route checks permissions first.
 */
export { loadLessonPage } from "./lib/load-lesson";
export { markLessonComplete } from "./lib/progress";
export { getCommentById } from "./lib/thread";
export { computeResult, getQuizById } from "./lib/quiz";
