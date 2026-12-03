import type { loadLessonPage } from "./lib/load-lesson";
import type { computeResult } from "./lib/quiz";

export type { RenderedComment } from "./lib/thread";

/** What the lesson page renders, as the loader hands it to the component. */
export type LessonPage = NonNullable<
  Awaited<ReturnType<typeof loadLessonPage>>
>;
export type FullLessonPage = Extract<LessonPage, { view: "full" }>;
export type LockedLessonPage = Extract<LessonPage, { view: "locked" }>;

/** A graded quiz attempt, as the quiz action hands it to the page. */
export type QuizResult = NonNullable<ReturnType<typeof computeResult>>;
