import { eq } from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import {
  comments,
  courses,
  lessons,
  modules,
  NotificationKind,
  NotificationSubjectType,
  users,
  UserRole,
} from "~/db/schema";
import { MAX_COMMENT_LENGTH, MIN_COMMENT_LENGTH } from "~/lib/comments";
import {
  createNotification,
  markReadBySubject,
} from "~/lib/notifications/notifications.server";

// ─── Comments ───
// Posting a Comment or a Reply on a lesson, and the Notifications that go
// with it. See GLOSSARY.md for Comment, Reply and Question.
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

// Posts the Comment and, in the same transaction, notifies the author of the
// Comment a Reply answers and the Instructor of a new Question. A Reply by the
// course's Instructor or a Platform Admin answers the Question, so its New
// Question Notification is marked read. Throws an Error whose message is safe
// to show the poster.
export function postComment(
  db: Db,
  userId: number,
  lessonId: number,
  parentId: number | null,
  body: string,
  now: Date
): PostedComment {
  const trimmed = assertValidCommentBody(body);

  const lesson = db
    .select({
      title: lessons.title,
      courseSlug: courses.slug,
      instructorId: courses.instructorId,
    })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .innerJoin(courses, eq(modules.courseId, courses.id))
    .where(eq(lessons.id, lessonId))
    .get();
  if (!lesson) {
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

  const author = db
    .select({ name: users.name, role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!author) {
    throw new Error("User not found");
  }

  const isStaffAuthor =
    userId === lesson.instructorId || author.role === UserRole.Admin;
  const isQuestion = parentId === null && !isStaffAuthor;

  const comment = db.transaction((tx) => {
    const inserted = tx
      .insert(comments)
      .values({
        userId,
        lessonId,
        parentId,
        body: trimmed,
        createdAt: now.toISOString(),
      })
      .returning()
      .get();

    if (parentAuthorId !== null && parentAuthorId !== userId) {
      createNotification(
        tx,
        {
          recipientUserId: parentAuthorId,
          kind: NotificationKind.CommentReply,
          data: {
            replierName: author.name,
            lessonTitle: lesson.title,
            courseSlug: lesson.courseSlug,
            lessonId,
            replyId: inserted.id,
          },
          subject: commentSubject(inserted.id),
        },
        now
      );
    }

    // Answering a Question: nobody needs to act on it any more.
    if (parentId !== null && isStaffAuthor) {
      markReadBySubject(
        tx,
        [NotificationKind.NewQuestion],
        commentSubject(parentId),
        now
      );
    }

    if (isQuestion) {
      createNotification(
        tx,
        {
          recipientUserId: lesson.instructorId,
          kind: NotificationKind.NewQuestion,
          data: { askerName: author.name, lessonTitle: lesson.title },
          subject: commentSubject(inserted.id),
        },
        now
      );
    }

    return inserted;
  });

  return { comment, parentAuthorId, isQuestion };
}

function commentSubject(commentId: number) {
  return { type: NotificationSubjectType.Comment, id: commentId };
}
