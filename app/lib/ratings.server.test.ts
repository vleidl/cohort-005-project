import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import {
  countUnread,
  listUnread,
} from "~/lib/notifications/notifications.server";
import { rateCourse } from "./ratings.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

function addStudent(name: string) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase()}@example.com`,
      role: UserRole.Student,
    })
    .returning()
    .get();
}

describe("rateCourse", () => {
  it("reports the first rating a course has ever had", () => {
    const result = rateCourse(db, base.user.id, base.course.id, 4);

    expect(result.rating.rating).toBe(4);
    expect(result.outcome).toBe("first_rating");
  });

  it("reports a later Student's rating as a new rating, not the first", () => {
    rateCourse(db, base.user.id, base.course.id, 4);
    const other = addStudent("Robin");

    const result = rateCourse(db, other.id, base.course.id, 2);

    expect(result.outcome).toBe("new_rating");
  });

  it("reports a Student rating the same course again as a changed rating", () => {
    const first = rateCourse(db, base.user.id, base.course.id, 4);

    const result = rateCourse(db, base.user.id, base.course.id, 5);

    expect(result.outcome).toBe("changed_rating");
    expect(result.rating.id).toBe(first.rating.id);
    expect(result.rating.rating).toBe(5);
  });

  it("refuses a rating outside one to five stars", () => {
    expect(() => rateCourse(db, base.user.id, base.course.id, 6)).toThrow();
  });

  it("refuses to rate a course that doesn't exist", () => {
    expect(() => rateCourse(db, base.user.id, 9999, 3)).toThrow(
      "Course not found"
    );
  });
});

describe("telling the Instructor about a course's first rating", () => {
  const NOW = new Date("2026-03-01T12:00:00.000Z");

  function plainText(notification: { text: { text: string }[] }) {
    return notification.text.map((segment) => segment.text).join("");
  }

  it("tells the course's Instructor, with the stars given", () => {
    rateCourse(db, base.user.id, base.course.id, 4, NOW);

    const [notification, ...rest] = listUnread(db, base.instructor.id);
    expect(rest).toEqual([]);
    expect(plainText(notification)).toBe(
      "Test Course got its first rating: ★★★★☆"
    );
    expect(notification).toMatchObject({
      important: false,
      actionLabel: "View",
      link: "/instructor/analytics",
      createdAt: NOW.toISOString(),
    });
    expect(countUnread(db, base.user.id)).toBe(0);
  });

  it("doesn't tell them again about a second Student's rating", () => {
    rateCourse(db, base.user.id, base.course.id, 4, NOW);
    const robin = addStudent("Robin");

    rateCourse(db, robin.id, base.course.id, 2, NOW);

    expect(countUnread(db, base.instructor.id)).toBe(1);
  });

  it("doesn't tell them again when a Student changes their rating", () => {
    rateCourse(db, base.user.id, base.course.id, 4, NOW);

    rateCourse(db, base.user.id, base.course.id, 1, NOW);

    const [notification, ...rest] = listUnread(db, base.instructor.id);
    expect(rest).toEqual([]);
    expect(plainText(notification)).toBe(
      "Test Course got its first rating: ★★★★☆"
    );
  });
});
