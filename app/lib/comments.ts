export const MIN_COMMENT_LENGTH = 1;
export const MAX_COMMENT_LENGTH = 5000;

/** The element id a Comment has on its lesson page, so links can land on it. */
export function commentAnchor(commentId: number): string {
  return `comment-${commentId}`;
}
