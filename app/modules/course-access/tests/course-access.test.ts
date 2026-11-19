import { describe, it, expect, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { createTestDb, seedBaseData, type TestDb } from "~/test/setup";
import * as schema from "~/db/schema";
import { UserRole } from "~/db/schema";
import type { Viewer } from "~/modules/viewer/index.server";
import { buyCourse, buyTeamLicence } from "~/lib/enrollments.server";
import { claimSeat } from "~/lib/seat-claims.server";
import { approveRefundRequest, raiseRefundRequest } from "~/lib/refunds.server";
import { fakeNotifications } from "~/lib/notifications.fake.server";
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

const NOW = new Date(2026, 9, 6, 12, 0, 0);

/** An Individual Purchase and the Enrollment it granted. */
async function buyAndEnroll(userId: number, country: string | null) {
  const bought = await buyCourse(
    db,
    {
      studentId: userId,
      courseId: course.id,
      amountPaid: 5000,
      country,
      now: NOW,
    },
    fakeNotifications()
  );
  if (!bought.ok) throw new Error(bought.error);
  return bought.purchase;
}

function enroll(userId: number) {
  return buyAndEnroll(userId, null);
}

/** A Team Licence with one Seat, bought by `buyerId` for others. */
function buyLicence(buyerId: number, country: string | null) {
  const [seat] = buyTeamLicence(db, {
    buyerId,
    courseId: course.id,
    amountPaid: 5000,
    country,
    seats: 1,
    now: NOW,
  }).seats;
  return seat;
}

/** Claims the Seat from `country`, which must match its Team Licence's. */
async function claim(seat: { code: string }, userId: number, country: string) {
  const claimed = await claimSeat(
    db,
    seat.code,
    userId,
    country,
    NOW,
    fakeNotifications()
  );
  if (!claimed.ok) throw new Error(claimed.error);
}

/** An Individual Purchase whose Refund Request was approved: no Enrollment. */
async function buyAndRefund(userId: number, country: string | null) {
  const purchase = await buyAndEnroll(userId, country);
  const raised = await raiseRefundRequest(
    db,
    purchase.id,
    userId,
    "Not for me.",
    NOW,
    fakeNotifications()
  );
  if (!raised.ok) throw new Error(raised.error);
  const approved = await approveRefundRequest(
    db,
    raised.refundRequestId,
    addUser("Pat Refunder", UserRole.Admin).id,
    null,
    NOW,
    fakeNotifications()
  );
  if (!approved.ok) throw new Error(approved.error);
}

describe("decide", () => {
  it("reports a course that doesn't exist, even to a signed-out Viewer", async () => {
    expect(access.decide(viewer(null), 9999)).toEqual({
      kind: "no-such-course",
    });
    expect(access.decide(viewer(student.id), 9999)).toEqual({
      kind: "no-such-course",
    });
  });

  it("reports a signed-out Viewer, with the course", async () => {
    const decision = access.decide(viewer(null), course.id);
    expect(decision.kind).toBe("signed-out");
    expect(decision.kind !== "no-such-course" && decision.course.id).toBe(
      course.id
    );
  });

  it("treats a signed-in id with no user behind it as signed out", async () => {
    expect(access.decide(viewer(9999), course.id).kind).toBe("signed-out");
  });

  it("refuses a Student with no Enrollment", async () => {
    expect(access.decide(viewer(student.id), course.id)).toMatchObject({
      kind: "not-enrolled",
      userId: student.id,
      course: { id: course.id },
    });
  });

  it("allows an enrolled Student, who is not staff", async () => {
    await enroll(student.id);
    expect(access.decide(viewer(student.id), course.id)).toMatchObject({
      kind: "allowed",
      userId: student.id,
      staff: false,
      enrolled: true,
      course: { id: course.id },
    });
  });

  it("allows the owning Instructor without an Enrollment, as staff", async () => {
    expect(access.decide(viewer(instructor.id), course.id)).toMatchObject({
      kind: "allowed",
      userId: instructor.id,
      staff: true,
      enrolled: false,
    });
  });

  it("allows a Platform Admin without an Enrollment, as staff", async () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(access.decide(viewer(admin.id), course.id)).toMatchObject({
      kind: "allowed",
      userId: admin.id,
      staff: true,
      enrolled: false,
    });
  });

  it("does not make another Instructor staff of a course they don't own", async () => {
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

    it("blocks a Student who bought at a discount and is now elsewhere, with both countries", async () => {
      await buyAndEnroll(student.id, "IN");
      expect(access.decide(viewer(student.id, "US"), course.id)).toMatchObject({
        kind: "ppp-blocked",
        userId: student.id,
        course: { id: course.id },
        purchaseCountry: "IN",
        currentCountry: "US",
      });
    });

    it("allows a discounted Student in the country they bought from", async () => {
      await buyAndEnroll(student.id, "IN");
      expect(access.decide(viewer(student.id, "IN"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("exempts staff, who have a discounted Purchase, from the check", async () => {
      const admin = addUser("Pat Admin", UserRole.Admin);
      await buyAndEnroll(admin.id, "IN");
      await buyAndEnroll(instructor.id, "IN");
      for (const id of [admin.id, instructor.id]) {
        expect(access.decide(viewer(id, "US"), course.id)).toMatchObject({
          kind: "allowed",
          staff: true,
        });
      }
    });

    it("never blocks on a Purchase with no country", async () => {
      await buyAndEnroll(student.id, null);
      expect(access.decide(viewer(student.id, "IN"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("never blocks on a Tier-1 (full-price) Purchase", async () => {
      await buyAndEnroll(student.id, "US");
      expect(access.decide(viewer(student.id, "IN"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("never blocks when the current country is unknown", async () => {
      await buyAndEnroll(student.id, "IN");
      expect(access.decide(viewer(student.id, null), course.id).kind).toBe(
        "allowed"
      );
    });

    it("blocks a Student on a Claimed Seat from a PPP Team Licence, reading from another country", async () => {
      const seat = buyLicence(addUser("Tess Admin").id, "IN");
      await claim(seat, student.id, "IN");
      expect(access.decide(viewer(student.id, "US"), course.id)).toMatchObject({
        kind: "ppp-blocked",
        purchaseCountry: "IN",
        currentCountry: "US",
      });
    });

    it("allows a Student on a Claimed Seat reading from the Team Licence's country", async () => {
      const seat = buyLicence(addUser("Tess Admin").id, "IN");
      await claim(seat, student.id, "IN");
      expect(access.decide(viewer(student.id, "IN"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("checks a Student whose earlier Purchase was refunded against their Seat's Team Licence", async () => {
      await buyAndRefund(student.id, "US");
      const seat = buyLicence(addUser("Tess Admin").id, "IN");
      await claim(seat, student.id, "IN");
      expect(access.decide(viewer(student.id, "US"), course.id)).toMatchObject({
        kind: "ppp-blocked",
        purchaseCountry: "IN",
        currentCountry: "US",
      });
    });

    it("checks a Team Admin against their own Individual Purchase, not their Team Licence", async () => {
      const teamAdmin = addUser("Tess Admin");
      buyLicence(teamAdmin.id, "IN");
      await buyAndEnroll(teamAdmin.id, "US");
      expect(access.decide(viewer(teamAdmin.id, "US"), course.id).kind).toBe(
        "allowed"
      );
    });

    it("never blocks on a course with PPP turned off", async () => {
      db.update(schema.courses)
        .set({ pppEnabled: false })
        .where(eq(schema.courses.id, course.id))
        .run();
      await buyAndEnroll(student.id, "IN");
      expect(access.decide(viewer(student.id, "US"), course.id).kind).toBe(
        "allowed"
      );
    });
  });
});

describe("decideStaff", () => {
  it("reports a course that doesn't exist", async () => {
    expect(access.decideStaff(viewer(instructor.id), 9999)).toEqual({
      kind: "no-such-course",
    });
  });

  it("reports a signed-out Viewer, with the course", async () => {
    expect(access.decideStaff(viewer(null), course.id)).toMatchObject({
      kind: "signed-out",
      course: { id: course.id },
    });
  });

  it("allows the owning Instructor and a Platform Admin", async () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    for (const id of [instructor.id, admin.id]) {
      expect(access.decideStaff(viewer(id), course.id)).toMatchObject({
        kind: "allowed",
        userId: id,
        course: { id: course.id },
      });
    }
  });

  it("reports anyone else as not staff, enrolled or not", async () => {
    const other = addUser("Olive Other", UserRole.Instructor);
    expect(access.decideStaff(viewer(other.id), course.id)).toMatchObject({
      kind: "not-staff",
      userId: other.id,
    });
    await enroll(student.id);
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
  it("refuses a course that doesn't exist with 404", async () => {
    expect(refusal(() => access.requireContent(viewer(null), 9999))).toEqual({
      status: 404,
      message: "Course not found.",
    });
  });

  it("refuses a signed-out Viewer with 401", async () => {
    expect(
      refusal(() => access.requireContent(viewer(null), course.id))
    ).toEqual({ status: 401, message: "Select a user from the DevUI panel." });
  });

  it("refuses a Student with no Enrollment with 403", async () => {
    expect(
      refusal(() => access.requireContent(viewer(student.id), course.id))
    ).toEqual({ status: 403, message: "You must be enrolled in this course." });
  });

  it("refuses a PPP-blocked Student with 403, naming both countries", async () => {
    db.update(schema.courses)
      .set({ price: 10000, pppEnabled: true })
      .where(eq(schema.courses.id, course.id))
      .run();
    await buyAndEnroll(student.id, "IN");
    expect(
      refusal(() => access.requireContent(viewer(student.id, "US"), course.id))
    ).toEqual({
      status: 403,
      message:
        "This course was bought with a PPP discount in India, so its content can't be read from United States.",
    });
  });

  it("returns the course, the user and whether they are staff on success", async () => {
    await enroll(student.id);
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
  it("lets the owning Instructor in and returns the course", async () => {
    expect(access.requireStaff(viewer(instructor.id), course.id)).toMatchObject(
      { course: { id: course.id, title: course.title }, userId: instructor.id }
    );
  });

  it("lets a Platform Admin in on any course", async () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(access.requireStaff(viewer(admin.id), course.id)).toMatchObject({
      course: { id: course.id },
      userId: admin.id,
    });
  });

  it("refuses another Instructor with 403", async () => {
    const other = addUser("Olive Other", UserRole.Instructor);
    expect(
      refusal(() => access.requireStaff(viewer(other.id), course.id))
    ).toEqual(NOT_STAFF);
  });

  it("refuses a Student, even an enrolled one, with the same 403", async () => {
    expect(
      refusal(() => access.requireStaff(viewer(student.id), course.id))
    ).toEqual(NOT_STAFF);
    await enroll(student.id);
    expect(
      refusal(() => access.requireStaff(viewer(student.id), course.id))
    ).toEqual(NOT_STAFF);
  });

  it("refuses a signed-out Viewer with 401", async () => {
    expect(refusal(() => access.requireStaff(viewer(null), course.id))).toEqual(
      SIGNED_OUT
    );
  });

  it("refuses a course that doesn't exist with 404, not 403", async () => {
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

  it("lets a Platform Admin in", async () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(access.requirePlatformAdmin(viewer(admin.id))).toEqual({
      userId: admin.id,
    });
  });

  it("refuses an Instructor and a Student with 403", async () => {
    expect(
      refusal(() => access.requirePlatformAdmin(viewer(instructor.id)))
    ).toEqual(NOT_ADMIN);
    expect(
      refusal(() => access.requirePlatformAdmin(viewer(student.id)))
    ).toEqual(NOT_ADMIN);
  });

  it("refuses a signed-out Viewer, or an id with no user, with 401", async () => {
    expect(refusal(() => access.requirePlatformAdmin(viewer(null)))).toEqual(
      SIGNED_OUT
    );
    expect(refusal(() => access.requirePlatformAdmin(viewer(9999)))).toEqual(
      SIGNED_OUT
    );
  });
});

describe("requireInstructorOrPlatformAdmin", () => {
  it("lets an Instructor in, who is not a Platform Admin", async () => {
    expect(
      access.requireInstructorOrPlatformAdmin(viewer(instructor.id))
    ).toEqual({
      userId: instructor.id,
      isPlatformAdmin: false,
    });
  });

  it("lets a Platform Admin in", async () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(access.requireInstructorOrPlatformAdmin(viewer(admin.id))).toEqual({
      userId: admin.id,
      isPlatformAdmin: true,
    });
  });

  it("refuses a Student with 403", async () => {
    expect(
      refusal(() => access.requireInstructorOrPlatformAdmin(viewer(student.id)))
    ).toEqual({
      status: 403,
      message: "Only Instructors and Platform Admins can do that.",
    });
  });

  it("refuses a signed-out Viewer with 401", async () => {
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

  it("lets an Instructor in", async () => {
    expect(access.requireInstructor(viewer(instructor.id))).toEqual({
      userId: instructor.id,
    });
  });

  it("refuses a Platform Admin and a Student with 403", async () => {
    const admin = addUser("Pat Admin", UserRole.Admin);
    expect(refusal(() => access.requireInstructor(viewer(admin.id)))).toEqual(
      NOT_INSTRUCTOR
    );
    expect(refusal(() => access.requireInstructor(viewer(student.id)))).toEqual(
      NOT_INSTRUCTOR
    );
  });

  it("refuses a signed-out Viewer with 401", async () => {
    expect(refusal(() => access.requireInstructor(viewer(null)))).toEqual(
      SIGNED_OUT
    );
  });
});

describe("isEnrolled", () => {
  it("counts a Student with an Enrollment", async () => {
    await enroll(student.id);
    expect(access.isEnrolled(viewer(student.id), course.id)).toBe(true);
  });

  it("still counts a PPP-blocked Student as enrolled", async () => {
    db.update(schema.courses)
      .set({ price: 10000, pppEnabled: true })
      .where(eq(schema.courses.id, course.id))
      .run();
    await buyAndEnroll(student.id, "IN");
    expect(access.decide(viewer(student.id, "US"), course.id).kind).toBe(
      "ppp-blocked"
    );
    expect(access.isEnrolled(viewer(student.id, "US"), course.id)).toBe(true);
  });

  it("does not count a Student with no Enrollment, or a signed-out Viewer", async () => {
    expect(access.isEnrolled(viewer(student.id), course.id)).toBe(false);
    expect(access.isEnrolled(viewer(null), course.id)).toBe(false);
  });

  it("does not count staff without an Enrollment, but does with one", async () => {
    expect(access.isEnrolled(viewer(instructor.id), course.id)).toBe(false);
    await enroll(instructor.id);
    expect(access.isEnrolled(viewer(instructor.id), course.id)).toBe(true);
  });

  it("is false for a course that doesn't exist", async () => {
    expect(access.isEnrolled(viewer(student.id), 9999)).toBe(false);
  });
});

describe("requireSignedIn", () => {
  it("returns the signed-in user's id, whatever their role", async () => {
    expect(access.requireSignedIn(viewer(student.id))).toEqual({
      userId: student.id,
    });
    expect(access.requireSignedIn(viewer(instructor.id))).toEqual({
      userId: instructor.id,
    });
  });

  it("refuses a signed-out Viewer, or an id with no user, with 401", async () => {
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

  it("lets a PPP-blocked Student in and returns the course", async () => {
    db.update(schema.courses)
      .set({ price: 10000, pppEnabled: true })
      .where(eq(schema.courses.id, course.id))
      .run();
    await buyAndEnroll(student.id, "IN");
    expect(
      access.requireEnrollment(viewer(student.id, "US"), course.id)
    ).toMatchObject({ course: { id: course.id }, userId: student.id });
  });

  it("refuses a Student with no Enrollment, and staff without one, with 403", async () => {
    expect(
      refusal(() => access.requireEnrollment(viewer(student.id), course.id))
    ).toEqual(NOT_ENROLLED);
    expect(
      refusal(() => access.requireEnrollment(viewer(instructor.id), course.id))
    ).toEqual(NOT_ENROLLED);
  });

  it("refuses a signed-out Viewer with 401", async () => {
    expect(
      refusal(() => access.requireEnrollment(viewer(null), course.id))
    ).toEqual(SIGNED_OUT);
  });

  it("refuses a course that doesn't exist with 404", async () => {
    expect(
      refusal(() => access.requireEnrollment(viewer(student.id), 9999))
    ).toEqual({ status: 404, message: "Course not found." });
  });
});
