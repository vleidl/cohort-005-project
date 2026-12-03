import type { loadLessonPage } from "./lib/load-lesson";

/** What the lesson page renders, as the loader hands it to the component. */
export type LessonPage = NonNullable<
  Awaited<ReturnType<typeof loadLessonPage>>
>;
export type FullLessonPage = Extract<LessonPage, { view: "full" }>;
export type LockedLessonPage = Extract<LessonPage, { view: "locked" }>;
