import { data } from "react-router";
import { countryName } from "~/lib/ppp";
import { UserRole } from "~/db/schema";
import type { Course, CourseAccessDecision, SignedInUser } from "./decide";

// The module owns every refusal message, so routes word them the same way.
export const SIGNED_OUT_MESSAGE = "Select a user from the DevUI panel.";
const NO_SUCH_COURSE_MESSAGE = "Course not found.";
const NOT_ENROLLED_MESSAGE = "You must be enrolled in this course.";

export type ContentGrant = {
  course: Course;
  userId: number;
  staff: boolean;
  enrolled: boolean;
};

/**
 * Turns a content decision into what the route needs, or throws the matching
 * React Router `data()` response: 404, 401 or 403.
 */
export function contentGrantOrThrow(
  decision: CourseAccessDecision
): ContentGrant {
  switch (decision.kind) {
    case "no-such-course":
      throw data(NO_SUCH_COURSE_MESSAGE, { status: 404 });
    case "signed-out":
      throw data(SIGNED_OUT_MESSAGE, { status: 401 });
    case "not-enrolled":
      throw data(NOT_ENROLLED_MESSAGE, { status: 403 });
    case "ppp-blocked":
      throw data(
        `This course was bought with a PPP discount in ${countryName(decision.purchaseCountry)}, so its content can't be read from ${countryName(decision.currentCountry)}.`,
        { status: 403 }
      );
    case "allowed": {
      const { course, userId, staff, enrolled } = decision;
      return { course, userId, staff, enrolled };
    }
  }
}

export type EnrollmentGrant = { course: Course; userId: number };

/**
 * Has an Enrollment, ignoring PPP: rating the course. Throws 404, 401, or 403
 * for anyone without an Enrollment, staff included.
 */
export function enrollmentGrantOrThrow(
  decision: CourseAccessDecision
): EnrollmentGrant {
  switch (decision.kind) {
    case "no-such-course":
      throw data(NO_SUCH_COURSE_MESSAGE, { status: 404 });
    case "signed-out":
      throw data(SIGNED_OUT_MESSAGE, { status: 401 });
    case "not-enrolled":
      throw data(NOT_ENROLLED_MESSAGE, { status: 403 });
    case "ppp-blocked":
      return { course: decision.course, userId: decision.userId };
    case "allowed":
      if (decision.enrolled) {
        return { course: decision.course, userId: decision.userId };
      }
      throw data(NOT_ENROLLED_MESSAGE, { status: 403 });
  }
}

const NOT_STAFF_MESSAGE =
  "Only this course's Instructor or a Platform Admin can do that.";

export type StaffGrant = { course: Course; userId: number };

/**
 * Staff of a course: its owning Instructor or a Platform Admin. Throws 404,
 * 401, or one 403 for everyone else, enrolled or not.
 */
export function staffGrantOrThrow(decision: CourseAccessDecision): StaffGrant {
  switch (decision.kind) {
    case "no-such-course":
      throw data(NO_SUCH_COURSE_MESSAGE, { status: 404 });
    case "signed-out":
      throw data(SIGNED_OUT_MESSAGE, { status: 401 });
    case "allowed":
      if (decision.staff) {
        return { course: decision.course, userId: decision.userId };
      }
      throw data(NOT_STAFF_MESSAGE, { status: 403 });
    case "not-enrolled":
    case "ppp-blocked":
      throw data(NOT_STAFF_MESSAGE, { status: 403 });
  }
}

const NOT_ADMIN_MESSAGE = "Only Platform Admins can do that.";
const NOT_INSTRUCTOR_OR_ADMIN_MESSAGE =
  "Only Instructors and Platform Admins can do that.";
const NOT_INSTRUCTOR_MESSAGE = "Only Instructors can do that.";

function signedInOrThrow(user: SignedInUser | null): SignedInUser {
  if (!user) throw data(SIGNED_OUT_MESSAGE, { status: 401 });
  return user;
}

/** Anyone signed in: pages about the Viewer's own things (saved lessons). */
export function signedInUserIdOrThrow(user: SignedInUser | null): {
  userId: number;
} {
  return { userId: signedInOrThrow(user).userId };
}

/** Platform Admins only: the admin pages. */
export function platformAdminOrThrow(user: SignedInUser | null): {
  userId: number;
} {
  const { userId, role } = signedInOrThrow(user);
  if (role !== UserRole.Admin) throw data(NOT_ADMIN_MESSAGE, { status: 403 });
  return { userId };
}

/** Instructors and Platform Admins: pages spanning someone's courses. */
export function instructorOrAdminOrThrow(user: SignedInUser | null): {
  userId: number;
  isAdmin: boolean;
} {
  const { userId, role } = signedInOrThrow(user);
  if (role !== UserRole.Instructor && role !== UserRole.Admin) {
    throw data(NOT_INSTRUCTOR_OR_ADMIN_MESSAGE, { status: 403 });
  }
  return { userId, isAdmin: role === UserRole.Admin };
}

/**
 * Instructors only, not Platform Admins: creating a course, so an admin never
 * ends up listed as a course's Instructor.
 */
export function instructorOrThrow(user: SignedInUser | null): {
  userId: number;
} {
  const { userId, role } = signedInOrThrow(user);
  if (role !== UserRole.Instructor) {
    throw data(NOT_INSTRUCTOR_MESSAGE, { status: 403 });
  }
  return { userId };
}
