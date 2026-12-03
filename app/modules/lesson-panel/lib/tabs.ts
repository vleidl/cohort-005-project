export type LessonPanelTabId = "discussion" | "notes";

export type LessonPanelTab = { id: LessonPanelTabId; label: string };

export type CountableComment = {
  deleted: boolean;
  replies: CountableComment[];
};

export function countVisibleComments(comments: CountableComment[]): number {
  return comments.reduce(
    (total, comment) =>
      total + (comment.deleted ? 0 : 1) + countVisibleComments(comment.replies),
    0
  );
}

export function buildTabs({
  comments,
  signedIn,
}: {
  comments: CountableComment[];
  signedIn: boolean;
}): LessonPanelTab[] {
  const count = countVisibleComments(comments);
  const discussion: LessonPanelTab = {
    id: "discussion",
    label:
      count > 0
        ? `Questions & Discussion (${count})`
        : "Questions & Discussion",
  };
  // A Note belongs to one Student, so somebody signed out has none to write.
  if (!signedIn) return [discussion];
  return [discussion, { id: "notes", label: "Your notes" }];
}
