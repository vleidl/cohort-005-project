import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { CourseStatus, NotificationKind, UserRole } from "~/db/schema";
import { listUnread } from "~/lib/notifications/notifications.server";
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

describe("changeCourseStatus notifies about archiving", () => {
  const NOW = new Date(2026, 9, 6, 12, 0, 0);

  function enrollStudent(name: string, email: string) {
    const student = db
      .insert(schema.users)
      .values({ name, email, role: UserRole.Student })
      .returning()
      .get();
    db.insert(schema.enrollments)
      .values({ userId: student.id, courseId: base.course.id })
      .run();
    return student;
  }

  it("tells every Student enrolled on the course that it was Archived", () => {
    const mia = enrollStudent("Mia Chen", "mia@example.com");
    const sam = enrollStudent("Sam Ortiz", "sam@example.com");

    changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Archived,
      base.instructor.id,
      NOW
    );

    for (const student of [mia, sam]) {
      expect(listUnread(db, student.id)).toEqual([
        expect.objectContaining({
          kind: NotificationKind.CourseArchived,
          important: true,
          createdAt: NOW.toISOString(),
          text: [
            { text: "Test Course", bold: true },
            { text: " has been archived" },
          ],
          actionLabel: "Open course",
          link: "/courses/test-course",
        }),
      ]);
    }
  });

  it("tells the Instructor which Platform Admin archived their course", () => {
    changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Archived,
      platformAdmin.id,
      NOW
    );

    expect(listUnread(db, base.instructor.id)).toEqual([
      expect.objectContaining({
        kind: NotificationKind.CourseArchivedByPlatformAdmin,
        important: true,
        createdAt: NOW.toISOString(),
        text: [
          { text: "Pat Admin", bold: true },
          { text: " archived your course " },
          { text: "Test Course", bold: true },
        ],
        link: `/instructor/${base.course.id}`,
      }),
    ]);
  });

  it("does not tell the Instructor about archiving their own course", () => {
    changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Archived,
      base.instructor.id,
      NOW
    );

    expect(listUnread(db, base.instructor.id)).toEqual([]);
  });

  it("tells nobody when a course is un-archived", () => {
    changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Archived,
      platformAdmin.id,
      NOW
    );
    const mia = enrollStudent("Mia Chen", "mia@example.com");

    changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Published,
      platformAdmin.id,
      NOW
    );

    expect(listUnread(db, mia.id)).toEqual([]);
    expect(listUnread(db, base.instructor.id)).toHaveLength(1);
  });

  it("tells nobody again when an Archived course is saved as Archived", () => {
    changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Archived,
      platformAdmin.id,
      NOW
    );
    const mia = enrollStudent("Mia Chen", "mia@example.com");

    changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Archived,
      platformAdmin.id,
      NOW
    );

    expect(listUnread(db, mia.id)).toEqual([]);
    expect(listUnread(db, base.instructor.id)).toHaveLength(1);
  });

  it("does not tell Students about other status changes", () => {
    const mia = enrollStudent("Mia Chen", "mia@example.com");

    changeCourseStatus(
      db,
      base.course.id,
      CourseStatus.Draft,
      platformAdmin.id,
      NOW
    );

    expect(listUnread(db, mia.id)).toEqual([]);
    expect(listUnread(db, base.instructor.id)).toEqual([]);
  });
});
