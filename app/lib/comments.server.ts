import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import {
  comments,
  courses,
  lessons,
  modules,
  users,
  UserRole,
} from "~/db/schema";
import { MAX_COMMENT_LENGTH, MIN_COMMENT_LENGTH } from "~/lib/comments";

// ─── Comments ───
// Posting a Comment or a Reply on a lesson. See GLOSSARY.md for Comment,
// Reply and Question.
//
// Every function takes the database first, so tests can hand in an in-memory
// one. Uses positional parameters (project convention).

type Db = BetterSQLite3Database<typeof schema>;

export type Comment = typeof comments.$inferSelect;

export type PostedComment = {
  comment: Comment;
  // For a Reply, who wrote the Comment it answers. Null for a top-level Comment.
  parentAuthorId: number | null;
  // Top-level, and not by the course's Instructor or a Platform Admin.
  isQuestion: boolean;
};

export function assertValidCommentBody(body: string): string {
  const trimmed = body.trim();
  if (trimmed.length < MIN_COMMENT_LENGTH) {
    throw new Error("Comment cannot be empty");
  }
  if (trimmed.length > MAX_COMMENT_LENGTH) {
    throw new Error(
      `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`
    );
  }
  return trimmed;
}

// Throws an Error whose message is safe to show the poster.
export function postComment(
  db: Db,
  userId: number,
  lessonId: number,
  parentId: number | null,
  body: string
): PostedComment {
  const trimmed = assertValidCommentBody(body);

  const course = db
    .select({ instructorId: courses.instructorId })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .where(eq(lessons.id, lessonId))
    .get();
  if (!course) {
    throw new Error("Lesson not found");
  }

  let parentAuthorId: number | null = null;
  if (parentId !== null) {
    const parent = db
      .select()
      .from(comments)
      .where(eq(comments.id, parentId))
      .get();
    if (!parent) {
      throw new Error("Parent comment not found");
    }
    if (parent.lessonId !== lessonId) {
      throw new Error("Parent comment belongs to a different lesson");
    }
    if (parent.parentId !== null) {
      throw new Error("Replies can only be one level deep");
    }
    parentAuthorId = parent.userId;
  }

  const comment = db
    .insert(comments)
    .values({ userId, lessonId, parentId, body: trimmed })
    .returning()
    .get();

  return {
    comment,
    parentAuthorId,
    isQuestion:
      parentId === null && !isStaffAuthor(db, userId, course.instructorId),
  };
}

function isStaffAuthor(db: Db, userId: number, instructorId: number): boolean {
  if (userId === instructorId) return true;
  const author = db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  return author?.role === UserRole.Admin;
}
