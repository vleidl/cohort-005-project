import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import { postComment } from "./comments.server";

type TestDb = ReturnType<typeof createTestDb>;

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
    const question = postComment(db, base.user.id, lessonId, null, "How?");

    const reply = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.comment.id,
      "  Like this.  "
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
    const posted = postComment(db, base.user.id, lessonId, null, "Why?");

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
    const posted = postComment(db, base.instructor.id, lessonId, null, "Note");

    expect(posted.isQuestion).toBe(false);
    expect(posted.parentAuthorId).toBeNull();
  });

  it("does not mark a top-level Comment by a Platform Admin as a Question", () => {
    const posted = postComment(db, platformAdmin.id, lessonId, null, "Note");

    expect(posted.isQuestion).toBe(false);
  });

  it("refuses to reply to a Reply", () => {
    const question = postComment(db, base.user.id, lessonId, null, "How?");
    const reply = postComment(
      db,
      base.instructor.id,
      lessonId,
      question.comment.id,
      "Like this."
    );

    expect(() =>
      postComment(db, base.user.id, lessonId, reply.comment.id, "Thanks")
    ).toThrow("Replies can only be one level deep");
  });

  it("refuses a Reply to a Comment on a different lesson", () => {
    const question = postComment(db, base.user.id, lessonId, null, "How?");

    expect(() =>
      postComment(
        db,
        base.instructor.id,
        otherLessonId,
        question.comment.id,
        "Hi"
      )
    ).toThrow("Parent comment belongs to a different lesson");
  });

  it("refuses an empty Comment", () => {
    expect(() => postComment(db, base.user.id, lessonId, null, "   ")).toThrow(
      "Comment cannot be empty"
    );
  });
});
