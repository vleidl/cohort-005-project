import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { NotificationKind, UserRole } from "~/db/schema";
import { postComment } from "./comments.server";
import { countUnread, listUnread } from "./notifications/notifications.server";

type TestDb = ReturnType<typeof createTestDb>;

const NOW = new Date(2026, 9, 6, 12, 0, 0);

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let platformAdmin: typeof schema.users.$inferSelect;
let lessonId: number;
let otherLessonId: number;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);

  platformAdmin = db
    .insert(schema.users)
    .values({
      name: "Pat Admin",
      email: "pat@example.com",
      role: UserRole.Admin,
    })
    .returning()
    .get();

  const module = db
    .insert(schema.modules)
    .values({ courseId: base.course.id, title: "Basics", position: 1 })
    .returning()
    .get();

  [lessonId, otherLessonId] = [1, 2].map(
    (position) =>
      db
        .insert(schema.lessons)
        .values({ moduleId: module.id, title: `Lesson ${position}`, position })
        .returning()
        .get().id
  );
});

describe("postComment", () => {
  it("posts a Reply and names the author of the Comment it answers", () => {
    const question = postComment(db, base.user.id, lessonId, null, "How?", NOW);

    const reply = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.comment.id,
      "  Like this.  ",
      NOW
    );

    expect(reply.comment).toMatchObject({
      userId: base.instructor.id,
      lessonId,
      parentId: question.comment.id,
      body: "Like this.",
    });
    expect(reply.parentAuthorId).toBe(base.user.id);
    expect(reply.isQuestion).toBe(false);
  });

  it("marks a top-level Comment by a Student as a Question", () => {
    const posted = postComment(db, base.user.id, lessonId, null, "Why?", NOW);

    expect(posted.comment).toMatchObject({
      userId: base.user.id,
      lessonId,
      parentId: null,
      body: "Why?",
    });
    expect(posted.parentAuthorId).toBeNull();
    expect(posted.isQuestion).toBe(true);
  });

  it("does not mark a top-level Comment by the course's Instructor as a Question", () => {
    const posted = postComment(
      db,
      base.instructor.id,
      lessonId,
      null,
      "Note",
      NOW
    );

    expect(posted.isQuestion).toBe(false);
    expect(posted.parentAuthorId).toBeNull();
  });

  it("does not mark a top-level Comment by a Platform Admin as a Question", () => {
    const posted = postComment(
      db,
      platformAdmin.id,
      lessonId,
      null,
      "Note",
      NOW
    );

    expect(posted.isQuestion).toBe(false);
  });

  it("refuses to reply to a Reply", () => {
    const question = postComment(db, base.user.id, lessonId, null, "How?", NOW);
    const reply = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.comment.id,
      "Like this.",
      NOW
    );

    expect(() =>
      postComment(db, base.user.id, lessonId, reply.comment.id, "Thanks", NOW)
    ).toThrow("Replies can only be one level deep");
  });

  it("refuses a Reply to a Comment on a different lesson", () => {
    const question = postComment(db, base.user.id, lessonId, null, "How?", NOW);

    expect(() =>
      postComment(
        db,
        base.instructor.id,
        otherLessonId,
        question.comment.id,
        "Hi",
        NOW
      )
    ).toThrow("Parent comment belongs to a different lesson");
  });

  it("refuses an empty Comment", () => {
    expect(() =>
      postComment(db, base.user.id, lessonId, null, "   ", NOW)
    ).toThrow("Comment cannot be empty");
  });
});

describe("notifying about a Reply", () => {
  it("tells the author of the Comment it answers", () => {
    const question = postComment(db, base.user.id, lessonId, null, "How?", NOW);

    const reply = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.comment.id,
      "Like this.",
      NOW
    );

    expect(listUnread(db, base.user.id)).toMatchObject([
      {
        important: true,
        createdAt: NOW.toISOString(),
        text: [
          { text: "Test Instructor", bold: true },
          { text: " replied to your comment on " },
          { text: "Lesson 1", bold: true },
        ],
        actionLabel: "View reply",
        link: `/courses/test-course/lessons/${lessonId}#comment-${reply.comment.id}`,
      },
    ]);
  });

  it("does not tell the author about their own Reply", () => {
    const question = postComment(db, base.user.id, lessonId, null, "How?", NOW);

    postComment(
      db,
      base.user.id,
      lessonId,
      question.comment.id,
      "Oh, I see.",
      NOW
    );

    expect(
      listUnread(db, base.user.id).filter(
        (n) => n.kind === NotificationKind.CommentReply
      )
    ).toEqual([]);
  });

  it("does not tell others who replied in the thread", () => {
    const otherStudent = db
      .insert(schema.users)
      .values({
        name: "Mia Chen",
        email: "mia@example.com",
        role: UserRole.Student,
      })
      .returning()
      .get();
    const question = postComment(db, base.user.id, lessonId, null, "How?", NOW);
    postComment(
      db,
      otherStudent.id,
      lessonId,
      question.comment.id,
      "Same Q",
      NOW
    );

    postComment(
      db,
      base.instructor.id,
      lessonId,
      question.comment.id,
      "Like this.",
      NOW
    );

    expect(listUnread(db, otherStudent.id)).toEqual([]);
    expect(listUnread(db, base.user.id)).toHaveLength(2);
  });
});

describe("notifying about a new Question", () => {
  it("tells the course's Instructor", () => {
    postComment(db, base.user.id, lessonId, null, "Why?", NOW);

    expect(listUnread(db, base.instructor.id)).toMatchObject([
      {
        important: true,
        text: [
          { text: "Test User", bold: true },
          { text: " asked a question on " },
          { text: "Lesson 1", bold: true },
        ],
        actionLabel: "Answer",
        link: "/instructor/questions",
      },
    ]);
  });

  it("is not sent for a top-level Comment by the Instructor or a Platform Admin", () => {
    postComment(db, base.instructor.id, lessonId, null, "Note", NOW);
    postComment(db, platformAdmin.id, lessonId, null, "Note", NOW);

    expect(listUnread(db, base.instructor.id)).toEqual([]);
  });

  it("is not sent for a Reply", () => {
    const comment = postComment(
      db,
      platformAdmin.id,
      lessonId,
      null,
      "Note",
      NOW
    );

    postComment(db, base.user.id, lessonId, comment.comment.id, "Thanks", NOW);

    expect(listUnread(db, base.instructor.id)).toEqual([]);
  });
});

describe("answering a Question", () => {
  it("marks its New Question Notification read when the Instructor replies, and no other", () => {
    const question = postComment(db, base.user.id, lessonId, null, "Why?", NOW);
    postComment(db, base.user.id, lessonId, null, "And?", NOW);

    postComment(
      db,
      base.instructor.id,
      lessonId,
      question.comment.id,
      "Because.",
      NOW
    );

    expect(countUnread(db, base.instructor.id)).toBe(1);
  });

  it("marks it read when a Platform Admin replies", () => {
    const question = postComment(db, base.user.id, lessonId, null, "Why?", NOW);

    postComment(
      db,
      platformAdmin.id,
      lessonId,
      question.comment.id,
      "Because.",
      NOW
    );

    expect(countUnread(db, base.instructor.id)).toBe(0);
  });

  it("is not done by a Reply from another Student", () => {
    const otherStudent = db
      .insert(schema.users)
      .values({
        name: "Mia Chen",
        email: "mia@example.com",
        role: UserRole.Student,
      })
      .returning()
      .get();
    const question = postComment(db, base.user.id, lessonId, null, "Why?", NOW);

    postComment(
      db,
      otherStudent.id,
      lessonId,
      question.comment.id,
      "Dunno",
      NOW
    );

    expect(countUnread(db, base.instructor.id)).toBe(1);
  });
});
