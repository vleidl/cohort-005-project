import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { CourseStatus, UserRole } from "~/db/schema";
import { changeCourseStatus } from "./course-status.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;
let platformAdmin: typeof schema.users.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
  platformAdmin = db
    .insert(schema.users)
    .values({ name: "Pat Admin", email: "pat@example.com", role: UserRole.Admin })
    .returning()
    .get();
});

describe("changeCourseStatus", () => {
  it("reports an Instructor archiving their own course", () => {
    const change = changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Archived,
      base.instructor.id
    );

    expect(change).toEqual({
      courseId: base.course.id,
      oldStatus: CourseStatus.Published,
      newStatus: CourseStatus.Archived,
      instructorId: base.instructor.id,
      changedById: base.instructor.id,
      changedByPlatformAdmin: false,
    });
  });

  it("reports a Platform Admin archiving an Instructor's course", () => {
    const change = changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Archived,
      platformAdmin.id
    );

    expect(change).toEqual({
      courseId: base.course.id,
      oldStatus: CourseStatus.Published,
      newStatus: CourseStatus.Archived,
      instructorId: base.instructor.id,
      changedById: platformAdmin.id,
      changedByPlatformAdmin: true,
    });
  });

  it("reports un-archiving, reading the Archived status left by the last change", () => {
    changeCourseStatus(db, base.course.id, CourseStatus.Archived, platformAdmin.id);

    const change = changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Published,
      base.instructor.id
    );

    expect(change).toMatchObject({
      oldStatus: CourseStatus.Archived,
      newStatus: CourseStatus.Published,
      changedByPlatformAdmin: false,
    });
  });

  it("reports publishing a Draft course", () => {
    changeCourseStatus(db, base.course.id, CourseStatus.Draft, base.instructor.id);

    const change = changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Published,
      platformAdmin.id
    );

    expect(change).toMatchObject({
      oldStatus: CourseStatus.Draft,
      newStatus: CourseStatus.Published,
      changedByPlatformAdmin: true,
    });
  });

  it("does not count a Platform Admin as one when it is their own course", () => {
    const ownCourse = db
      .insert(schema.courses)
      .values({
        title: "Admin Course",
        slug: "admin-course",
        description: "Taught by a Platform Admin",
        salesCopy: "## Admin Course",
        instructorId: platformAdmin.id,
        categoryId: base.category.id,
        status: CourseStatus.Published,
      })
      .returning()
      .get();

    const change = changeCourseStatus(
      db,
      ownCourse.id,
      CourseStatus.Archived,
      platformAdmin.id
    );

    expect(change).toMatchObject({ changedByPlatformAdmin: false });
  });

  it("returns null for a course that does not exist", () => {
    expect(
      changeCourseStatus(db, 9999, CourseStatus.Archived, platformAdmin.id)
    ).toBeNull();
  });
});
