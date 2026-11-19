import { data } from "react-router";
import { countryName } from "~/lib/ppp";
import { UserRole } from "~/db/schema";
import type {
  Course,
  CourseAccessDecision,
  SignedInUser,
  StaffDecision,
} from "./decide";

// The module owns every refusal message, so routes word them the same way.
export const SIGNED_OUT_MESSAGE = "Select a user from the DevUI panel.";
const NO_SUCH_COURSE_MESSAGE = "Course not found.";
const NOT_ENROLLED_MESSAGE = "You must be enrolled in this course.";
const NOT_STAFF_MESSAGE =
  "Only this course's Instructor or a Platform Admin can do that.";
const NOT_PLATFORM_ADMIN_MESSAGE = "Only Platform Admins can do that.";
const NOT_INSTRUCTOR_OR_PLATFORM_ADMIN_MESSAGE =
  "Only Instructors and Platform Admins can do that.";
const NOT_INSTRUCTOR_MESSAGE = "Only Instructors can do that.";

/** A signed-in Viewer let through a guard that isn't about one course. */
export type SignedInGrant = { userId: number };

/** A signed-in Viewer let through a course guard, with the course. */
export type CourseGrant = SignedInGrant & { course: Course };

export type EnrollmentGrant = CourseGrant;
export type StaffGrant = CourseGrant;
export type ContentGrant = CourseGrant & { staff: boolean; enrolled: boolean };
export type InstructorOrPlatformAdminGrant = SignedInGrant & {
  isPlatformAdmin: boolean;
};

type CourseDecision = { kind: string; course?: Course };

/**
 * Throws the refusals every course guard shares: 404 for a course that
 * doesn't exist, then 401 for a signed-out Viewer. What's left is a signed-in
 * Viewer on a real course.
 */
function throwIfNoCourseOrSignedOut<D extends CourseDecision>(
  decision: D
): asserts decision is Exclude<
  D,
  { kind: "no-such-course" } | { kind: "signed-out" }
> {
  if (decision.kind === "no-such-course") {
    throw data(NO_SUCH_COURSE_MESSAGE, { status: 404 });
  }
  if (decision.kind === "signed-out") {
    throw data(SIGNED_OUT_MESSAGE, { status: 401 });
  }
}

/**
 * Turns a content decision into what the route needs, or throws the matching
 * React Router `data()` response: 404, 401 or 403.
 *
 * Two 403 messages, not one: user story 6 of #64 has the PPP refusal name the
 * Purchase's country and the current one, which no shared message can do.
 */
export function contentGrantOrThrow(
  decision: CourseAccessDecision
): ContentGrant {
  throwIfNoCourseOrSignedOut(decision);
  switch (decision.kind) {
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

/**
 * Has an Enrollment, ignoring PPP: rating the course. Throws 404, 401, or 403
 * for anyone without an Enrollment, staff included.
 */
export function enrollmentGrantOrThrow(
  decision: CourseAccessDecision
): EnrollmentGrant {
  throwIfNoCourseOrSignedOut(decision);
  if (
    decision.kind === "ppp-blocked" ||
    (decision.kind === "allowed" && decision.enrolled)
  ) {
    return { course: decision.course, userId: decision.userId };
  }
  throw data(NOT_ENROLLED_MESSAGE, { status: 403 });
}

/**
 * Staff of a course: its owning Instructor or a Platform Admin. Throws 404,
 * 401, or one 403 for everyone else, enrolled or not.
 */
export function staffGrantOrThrow(decision: StaffDecision): StaffGrant {
  throwIfNoCourseOrSignedOut(decision);
  if (decision.kind === "not-staff") {
    throw data(NOT_STAFF_MESSAGE, { status: 403 });
  }
  return { course: decision.course, userId: decision.userId };
}

function signedInOrThrow(user: SignedInUser | null): SignedInUser {
  if (!user) throw data(SIGNED_OUT_MESSAGE, { status: 401 });
  return user;
}

/** Anyone signed in: pages about the Viewer's own things (saved lessons). */
export function signedInGrantOrThrow(user: SignedInUser | null): SignedInGrant {
  return { userId: signedInOrThrow(user).userId };
}

/** Platform Admins only: the admin pages. */
export function platformAdminGrantOrThrow(
  user: SignedInUser | null
): SignedInGrant {
  const { userId, role } = signedInOrThrow(user);
  if (role !== UserRole.Admin) {
    throw data(NOT_PLATFORM_ADMIN_MESSAGE, { status: 403 });
  }
  return { userId };
}

/** Instructors and Platform Admins: pages spanning someone's courses. */
export function instructorOrPlatformAdminGrantOrThrow(
  user: SignedInUser | null
): InstructorOrPlatformAdminGrant {
  const { userId, role } = signedInOrThrow(user);
  if (role !== UserRole.Instructor && role !== UserRole.Admin) {
    throw data(NOT_INSTRUCTOR_OR_PLATFORM_ADMIN_MESSAGE, { status: 403 });
  }
  return { userId, isPlatformAdmin: role === UserRole.Admin };
}

/**
 * Instructors only, not Platform Admins: creating a course, so a Platform
 * Admin never ends up listed as a course's Instructor.
 */
export function instructorGrantOrThrow(
  user: SignedInUser | null
): SignedInGrant {
  const { userId, role } = signedInOrThrow(user);
  if (role !== UserRole.Instructor) {
    throw data(NOT_INSTRUCTOR_MESSAGE, { status: 403 });
  }
  return { userId };
}
