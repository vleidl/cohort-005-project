import {
  buildTabs,
  type CountableComment,
  type LessonPanelTab,
} from "./lib/tabs";

export type {
  CountableComment,
  LessonPanelTab,
  LessonPanelTabId,
} from "./lib/tabs";

/**
 * The tabs of the panel under a lesson, where the Student's Note sits beside
 * the lesson's Questions & Discussion. The first tab is the one that opens.
 */
export function lessonPanelTabs(input: {
  comments: CountableComment[];
  signedIn: boolean;
}): LessonPanelTab[] {
  return buildTabs(input);
}
