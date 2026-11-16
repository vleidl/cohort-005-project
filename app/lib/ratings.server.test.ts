import { beforeEach, describe, expect, it } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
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
