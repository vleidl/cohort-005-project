import { data } from "react-router";
import { countryName } from "~/lib/ppp";
import type { Course, CourseAccessDecision } from "./decide";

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
