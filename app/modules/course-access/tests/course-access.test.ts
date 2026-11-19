import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import type { Viewer } from "~/modules/viewer/index.server";
import { createCourseAccess } from "../index.server";

let db: TestDb;
let access: ReturnType<typeof createCourseAccess>;
let student: typeof schema.users.$inferSelect;
let instructor: typeof schema.users.$inferSelect;
let course: typeof schema.courses.$inferSelect;

beforeEach(() => {
  db = createTestDb();
  const base = seedBaseData(db);
  student = base.user;
  instructor = base.instructor;
  course = base.course;
  access = createCourseAccess(db);
});

// ─── Fixtures ───

function viewer(userId: number | null, country: string | null = null): Viewer {
  return { userId, country };
}

function addUser(name: string, role = UserRole.Student) {
  return db
    .insert(schema.users)
    .values({
      name,
      email: `${name.toLowerCase().replaceAll(" ", ".")}@example.com`,
      role,
    })
    .returning()
    .get();
}

function buy(userId: number, country: string | null) {
  return db
    .insert(schema.purchases)
    .values({ userId, courseId: course.id, amountPaid: 5000, country })
    .returning()
    .get();
}

/** An Individual Purchase and the Enrollment it granted. */
function buyAndEnroll(userId: number, country: string | null) {
  const purchase = buy(userId, country);
  db.insert(schema.enrollments)
    .values({ userId, courseId: course.id, purchaseId: purchase.id })
    .run();
}

function enroll(userId: number) {
  buyAndEnroll(userId, null);
}

/** A Team Licence with one Seat, bought by `buyerId` for others. */
function buyTeamLicence(buyerId: number, country: string | null) {
  const purchase = buy(buyerId, country);
  const team = db.insert(schema.teams).values({}).returning().get();
  return db
    .insert(schema.coupons)
    .values({
      teamId: team.id,
      courseId: course.id,
      code: `SEAT-${purchase.id}`,
      purchaseId: purchase.id,
    })
    .returning()
    .get();
}

function claimSeat(seat: typeof schema.coupons.$inferSelect, userId: number) {
  db.update(schema.coupons)
    .set({ redeemedByUserId: userId, redeemedAt: new Date().toISOString() })
    .where(eq(schema.coupons.id, seat.id))
    .run();
  db.insert(schema.enrollments)
    .values({
      userId,
      courseId: course.id,
      purchaseId: seat.purchaseId,
      seatId: seat.id,
    })
    .run();
}

/** An Individual Purchase whose Refund Request was approved: no Enrollment. */
function buyAndRefund(userId: number, country: string | null) {
  const purchase = buy(userId, country);
  db.insert(schema.refunds)
    .values({
      purchaseId: purchase.id,
      status: schema.RefundStatus.Approved,
      reason: "Not for me.",
      amountRefunded: purchase.amountPaid,
    })
    .run();
}

describe("decide", () => {
  it("reports a course that doesn't exist, even to a signed-out Viewer", () => {
    expect(access.decide(viewer(null), 9999)).toEqual({
      kind: "no-such-course",
    });
    expect(access.decide(viewer(student.id), 9999)).toEqual({
      kind: "no-such-course",
    });
  });

  it("reports a signed-out Viewer, with the course", () => {
    const decision = access.decide(viewer(null), course.id);
    expect(decision.kind).toBe("signed-out");
    expect(decision.kind !== "no-such-course" && decision.course.id).toBe(
      course.id
    );
  });

  it("treats a signed-in id with no user behind it as signed out", () => {
    expect(access.decide(viewer(9999), course.id).kind).toBe("signed-out");
  });

  it("refuses a Student with no Enrollment", () => {
    expect(access.decide(viewer(student.id), course.id)).toMatchObject({
      kind: "not-enrolled",
      userId: student.id,
      course: { id: course.id },
    });
  });

  it("allows an enrolled Student, who is not staff", () => {
    enroll(student.id);
    expect(access.decide(viewer(student.id), course.id)).toMatchObject({
      kind: "allowed",
      userId: student.id,
      staff: false,
      enrolled: true,
      course: { id: course.id },
    });
  });

  it("allows the owning Instructor without an Enrollment, as staff", () => {
    expect(access.decide(viewer(instructor.id), course.id)).toMatchObject({
      kind: "allowed",
      userId: instructor.id,
      staff: true,
      enrolled: false,
    });
  });

  it("allows a Platform Admin without an Enrollment, as staff", () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(access.decide(viewer(admin.id), course.id)).toMatchObject({
      kind: "allowed",
      userId: admin.id,
      staff: true,
      enrolled: false,
    });
  });

  it("does not make another Instructor staff of a course they don't own", () => {
    const other = addUser("Olive Other", UserRole.Instructor);
    expect(access.decide(viewer(other.id), course.id).kind).toBe(
      "not-enrolled"
    );
  });

  describe("PPP", () => {
    beforeEach(() => {
      db.update(schema.courses)
        .set({ price: 10000, pppEnabled: true })
        .where(eq(schema.courses.id, course.id))
        .run();
    });

    it("blocks a Student who bought at a discount and is now elsewhere, with both countries", () => {
      buyAndEnroll(student.id, "IN");
      expect(access.decide(viewer(student.id, "US"), course.id)).toMatchObject({
        kind: "ppp-blocked",
        userId: student.id,
        course: { id: course.id },
        purchaseCountry: "IN",
        currentCountry: "US",
      });
    });

    it("allows a discounted Student in the country they bought from", () => {
      buyAndEnroll(student.id, "IN");
      expect(access.decide(viewer(student.id, "IN"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("exempts staff, who have a discounted Purchase, from the check", () => {
      const admin = addUser("Pat Admin", UserRole.Admin);
      buyAndEnroll(admin.id, "IN");
      buyAndEnroll(instructor.id, "IN");
      for (const id of [admin.id, instructor.id]) {
        expect(access.decide(viewer(id, "US"), course.id)).toMatchObject({
          kind: "allowed",
          staff: true,
        });
      }
    });

    it("never blocks on a Purchase with no country", () => {
      buyAndEnroll(student.id, null);
      expect(access.decide(viewer(student.id, "IN"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("never blocks on a Tier-1 (full-price) Purchase", () => {
      buyAndEnroll(student.id, "US");
      expect(access.decide(viewer(student.id, "IN"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("never blocks when the current country is unknown", () => {
      buyAndEnroll(student.id, "IN");
      expect(access.decide(viewer(student.id, null), course.id).kind).toBe(
        "allowed"
      );
    });

    it("blocks a Student on a Claimed Seat from a PPP Team Licence, reading from another country", () => {
      const seat = buyTeamLicence(addUser("Tess Admin").id, "IN");
      claimSeat(seat, student.id);
      expect(access.decide(viewer(student.id, "US"), course.id)).toMatchObject({
        kind: "ppp-blocked",
        purchaseCountry: "IN",
        currentCountry: "US",
      });
    });

    it("allows a Student on a Claimed Seat reading from the Team Licence's country", () => {
      const seat = buyTeamLicence(addUser("Tess Admin").id, "IN");
      claimSeat(seat, student.id);
      expect(access.decide(viewer(student.id, "IN"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("checks a Student whose earlier Purchase was refunded against their Seat's Team Licence", () => {
      buyAndRefund(student.id, "US");
      const seat = buyTeamLicence(addUser("Tess Admin").id, "IN");
      claimSeat(seat, student.id);
      expect(access.decide(viewer(student.id, "US"), course.id)).toMatchObject({
        kind: "ppp-blocked",
        purchaseCountry: "IN",
        currentCountry: "US",
      });
    });

    it("checks a Team Admin against their own Individual Purchase, not their Team Licence", () => {
      const teamAdmin = addUser("Tess Admin");
      buyTeamLicence(teamAdmin.id, "IN");
      buyAndEnroll(teamAdmin.id, "US");
      expect(access.decide(viewer(teamAdmin.id, "US"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("never blocks on a course with PPP turned off", () => {
      db.update(schema.courses)
        .set({ pppEnabled: false })
        .where(eq(schema.courses.id, course.id))
        .run();
      buyAndEnroll(student.id, "IN");
      expect(access.decide(viewer(student.id, "US"), course.id).kind).toBe(
        "allowed"
      );
    });
  });
});

describe("decideStaff", () => {
  it("reports a course that doesn't exist", () => {
    expect(access.decideStaff(viewer(instructor.id), 9999)).toEqual({
      kind: "no-such-course",
    });
  });

  it("reports a signed-out Viewer, with the course", () => {
    expect(access.decideStaff(viewer(null), course.id)).toMatchObject({
      kind: "signed-out",
      course: { id: course.id },
    });
  });

  it("allows the owning Instructor and a Platform Admin", () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    for (const id of [instructor.id, admin.id]) {
      expect(access.decideStaff(viewer(id), course.id)).toMatchObject({
        kind: "allowed",
        userId: id,
        course: { id: course.id },
      });
    }
  });

  it("reports anyone else as not staff, enrolled or not", () => {
    const other = addUser("Olive Other", UserRole.Instructor);
    expect(access.decideStaff(viewer(other.id), course.id)).toMatchObject({
      kind: "not-staff",
      userId: other.id,
    });
    enroll(student.id);
    expect(access.decideStaff(viewer(student.id), course.id)).toMatchObject({
      kind: "not-staff",
      userId: student.id,
    });
  });
});

// A guard throws React Router's `data()` result; read its status and message.
function refusal(run: () => unknown) {
  try {
    run();
  } catch (thrown) {
    const response = thrown as { data: unknown; init: ResponseInit | null };
    return { status: response.init?.status, message: response.data };
  }
  throw new Error("expected the guard to refuse");
}

describe("requireContent", () => {
  it("refuses a course that doesn't exist with 404", () => {
    expect(refusal(() => access.requireContent(viewer(null), 9999))).toEqual({
      status: 404,
      message: "Course not found.",
    });
  });

  it("refuses a signed-out Viewer with 401", () => {
    expect(
      refusal(() => access.requireContent(viewer(null), course.id))
    ).toEqual({ status: 401, message: "Select a user from the DevUI panel." });
  });

  it("refuses a Student with no Enrollment with 403", () => {
    expect(
      refusal(() => access.requireContent(viewer(student.id), course.id))
    ).toEqual({ status: 403, message: "You must be enrolled in this course." });
  });

  it("refuses a PPP-blocked Student with 403, naming both countries", () => {
    db.update(schema.courses)
      .set({ price: 10000, pppEnabled: true })
      .where(eq(schema.courses.id, course.id))
      .run();
    buyAndEnroll(student.id, "IN");
    expect(
      refusal(() => access.requireContent(viewer(student.id, "US"), course.id))
    ).toEqual({
      status: 403,
      message:
        "This course was bought with a PPP discount in India, so its content can't be read from United States.",
    });
  });

  it("returns the course, the user and whether they are staff on success", () => {
    enroll(student.id);
    expect(access.requireContent(viewer(student.id), course.id)).toMatchObject({
      course: { id: course.id, title: course.title },
      userId: student.id,
      staff: false,
    });
    expect(
      access.requireContent(viewer(instructor.id), course.id)
    ).toMatchObject({
      course: { id: course.id },
      userId: instructor.id,
      staff: true,
    });
  });
});

const NOT_STAFF = {
  status: 403,
  message: "Only this course's Instructor or a Platform Admin can do that.",
};
const SIGNED_OUT = {
  status: 401,
  message: "Select a user from the DevUI panel.",
};

describe("requireStaff", () => {
  it("lets the owning Instructor in and returns the course", () => {
    expect(access.requireStaff(viewer(instructor.id), course.id)).toMatchObject(
      { course: { id: course.id, title: course.title }, userId: instructor.id }
    );
  });

  it("lets a Platform Admin in on any course", () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(access.requireStaff(viewer(admin.id), course.id)).toMatchObject({
      course: { id: course.id },
      userId: admin.id,
    });
  });

  it("refuses another Instructor with 403", () => {
    const other = addUser("Olive Other", UserRole.Instructor);
    expect(
      refusal(() => access.requireStaff(viewer(other.id), course.id))
    ).toEqual(NOT_STAFF);
  });

  it("refuses a Student, even an enrolled one, with the same 403", () => {
    expect(
      refusal(() => access.requireStaff(viewer(student.id), course.id))
    ).toEqual(NOT_STAFF);
    enroll(student.id);
    expect(
      refusal(() => access.requireStaff(viewer(student.id), course.id))
    ).toEqual(NOT_STAFF);
  });

  it("refuses a signed-out Viewer with 401", () => {
    expect(refusal(() => access.requireStaff(viewer(null), course.id))).toEqual(
      SIGNED_OUT
    );
  });

  it("refuses a course that doesn't exist with 404, not 403", () => {
    const other = addUser("Olive Other", UserRole.Instructor);
    expect(refusal(() => access.requireStaff(viewer(other.id), 9999))).toEqual({
      status: 404,
      message: "Course not found.",
    });
  });
});

describe("requirePlatformAdmin", () => {
  const NOT_ADMIN = {
    status: 403,
    message: "Only Platform Admins can do that.",
  };

  it("lets a Platform Admin in", () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(access.requirePlatformAdmin(viewer(admin.id))).toEqual({
      userId: admin.id,
    });
  });

  it("refuses an Instructor and a Student with 403", () => {
    expect(
      refusal(() => access.requirePlatformAdmin(viewer(instructor.id)))
    ).toEqual(NOT_ADMIN);
    expect(
      refusal(() => access.requirePlatformAdmin(viewer(student.id)))
    ).toEqual(NOT_ADMIN);
  });

  it("refuses a signed-out Viewer, or an id with no user, with 401", () => {
    expect(refusal(() => access.requirePlatformAdmin(viewer(null)))).toEqual(
      SIGNED_OUT
    );
    expect(refusal(() => access.requirePlatformAdmin(viewer(9999)))).toEqual(
      SIGNED_OUT
    );
  });
});

describe("requireInstructorOrPlatformAdmin", () => {
  it("lets an Instructor in, who is not a Platform Admin", () => {
    expect(
      access.requireInstructorOrPlatformAdmin(viewer(instructor.id))
    ).toEqual({
      userId: instructor.id,
      isPlatformAdmin: false,
    });
  });

  it("lets a Platform Admin in", () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(access.requireInstructorOrPlatformAdmin(viewer(admin.id))).toEqual({
      userId: admin.id,
      isPlatformAdmin: true,
    });
  });

  it("refuses a Student with 403", () => {
    expect(
      refusal(() => access.requireInstructorOrPlatformAdmin(viewer(student.id)))
    ).toEqual({
      status: 403,
      message: "Only Instructors and Platform Admins can do that.",
    });
  });

  it("refuses a signed-out Viewer with 401", () => {
    expect(
      refusal(() => access.requireInstructorOrPlatformAdmin(viewer(null)))
    ).toEqual(SIGNED_OUT);
  });
});

describe("requireInstructor", () => {
  const NOT_INSTRUCTOR = {
    status: 403,
    message: "Only Instructors can do that.",
  };

  it("lets an Instructor in", () => {
    expect(access.requireInstructor(viewer(instructor.id))).toEqual({
      userId: instructor.id,
    });
  });

  it("refuses a Platform Admin and a Student with 403", () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(refusal(() => access.requireInstructor(viewer(admin.id)))).toEqual(
      NOT_INSTRUCTOR
    );
    expect(refusal(() => access.requireInstructor(viewer(student.id)))).toEqual(
      NOT_INSTRUCTOR
    );
  });

  it("refuses a signed-out Viewer with 401", () => {
    expect(refusal(() => access.requireInstructor(viewer(null)))).toEqual(
      SIGNED_OUT
    );
  });
});

describe("isEnrolled", () => {
  it("counts a Student with an Enrollment", () => {
    enroll(student.id);
    expect(access.isEnrolled(viewer(student.id), course.id)).toBe(true);
  });

  it("still counts a PPP-blocked Student as enrolled", () => {
    db.update(schema.courses)
      .set({ price: 10000, pppEnabled: true })
      .where(eq(schema.courses.id, course.id))
      .run();
    buyAndEnroll(student.id, "IN");
    expect(access.decide(viewer(student.id, "US"), course.id).kind).toBe(
      "ppp-blocked"
    );
    expect(access.isEnrolled(viewer(student.id, "US"), course.id)).toBe(true);
  });

  it("does not count a Student with no Enrollment, or a signed-out Viewer", () => {
    expect(access.isEnrolled(viewer(student.id), course.id)).toBe(false);
    expect(access.isEnrolled(viewer(null), course.id)).toBe(false);
  });

  it("does not count staff without an Enrollment, but does with one", () => {
    expect(access.isEnrolled(viewer(instructor.id), course.id)).toBe(false);
    enroll(instructor.id);
    expect(access.isEnrolled(viewer(instructor.id), course.id)).toBe(true);
  });

  it("is false for a course that doesn't exist", () => {
    expect(access.isEnrolled(viewer(student.id), 9999)).toBe(false);
  });
});

describe("requireSignedIn", () => {
  it("returns the signed-in user's id, whatever their role", () => {
    expect(access.requireSignedIn(viewer(student.id))).toEqual({
      userId: student.id,
    });
    expect(access.requireSignedIn(viewer(instructor.id))).toEqual({
      userId: instructor.id,
    });
  });

  it("refuses a signed-out Viewer, or an id with no user, with 401", () => {
    expect(refusal(() => access.requireSignedIn(viewer(null)))).toEqual(
      SIGNED_OUT
    );
    expect(refusal(() => access.requireSignedIn(viewer(9999)))).toEqual(
      SIGNED_OUT
    );
  });
});

describe("requireEnrollment", () => {
  const NOT_ENROLLED = {
    status: 403,
    message: "You must be enrolled in this course.",
  };

  it("lets a PPP-blocked Student in and returns the course", () => {
    db.update(schema.courses)
      .set({ price: 10000, pppEnabled: true })
      .where(eq(schema.courses.id, course.id))
      .run();
    buyAndEnroll(student.id, "IN");
    expect(
      access.requireEnrollment(viewer(student.id, "US"), course.id)
    ).toMatchObject({ course: { id: course.id }, userId: student.id });
  });

  it("refuses a Student with no Enrollment, and staff without one, with 403", () => {
    expect(
      refusal(() => access.requireEnrollment(viewer(student.id), course.id))
    ).toEqual(NOT_ENROLLED);
    expect(
      refusal(() => access.requireEnrollment(viewer(instructor.id), course.id))
    ).toEqual(NOT_ENROLLED);
  });

  it("refuses a signed-out Viewer with 401", () => {
    expect(
      refusal(() => access.requireEnrollment(viewer(null), course.id))
    ).toEqual(SIGNED_OUT);
  });

  it("refuses a course that doesn't exist with 404", () => {
    expect(
      refusal(() => access.requireEnrollment(viewer(student.id), 9999))
    ).toEqual({ status: 404, message: "Course not found." });
  });
});
