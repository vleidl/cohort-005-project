import { db } from "~/db";
import type { Viewer } from "~/modules/viewer/index.server";
import {
  decide,
  decideStaff,
  isEnrolled,
  signedInUser,
  type CourseAccessDecision,
  type Db,
  type StaffDecision,
} from "./lib/decide";
import {
  contentGrantOrThrow,
  enrollmentGrantOrThrow,
  instructorGrantOrThrow,
  instructorOrPlatformAdminGrantOrThrow,
  platformAdminGrantOrThrow,
  signedInGrantOrThrow,
  staffGrantOrThrow,
  type ContentGrant,
  type EnrollmentGrant,
  type InstructorOrPlatformAdminGrant,
  type SignedInGrant,
  type StaffGrant,
} from "./lib/guards";

export type { Course, CourseAccessDecision, StaffDecision } from "./lib/decide";
export type {
  ContentGrant,
  CourseGrant,
  EnrollmentGrant,
  InstructorOrPlatformAdminGrant,
  SignedInGrant,
  StaffGrant,
} from "./lib/guards";

/**
 * Course Access bound to a database: what a Viewer may do on a course. Read
 * only; it never writes. The app uses `courseAccess`; tests build their own
 * against a test database.
 *
 * Two layers:
 * - `decide` (content) and `decideStaff` (staff) answer with one typed
 *   decision and never throw on a denial. Use them when a denial still
 *   renders something (the lesson paywall).
 * - `require*` guards are built on them and throw the React Router `data()`
 *   response for a denial (401, 403, 404). On success the course guards return
 *   the course, so routes don't load it again. Every guard uses the same 401.
 */
export function createCourseAccess(database: Db) {
  return {
    /**
     * May this Viewer read this course's content? Staff (the owning
     * Instructor, Platform Admins) always may, and are exempt from PPP.
     * A `ppp-blocked` Student is still enrolled; only content is withheld.
     */
    decide(viewer: Viewer, courseId: number): CourseAccessDecision {
      return decide(database, viewer, courseId);
    },

    /**
     * Is this Viewer staff of this course: its owning Instructor or a
     * Platform Admin? Never throws on a denial; `requireStaff` is built on it.
     */
    decideStaff(viewer: Viewer, courseId: number): StaffDecision {
      return decideStaff(database, viewer, courseId);
    },

    /**
     * Has the Viewer an Enrollment in this course? PPP is ignored: a
     * PPP-blocked Student counts. Use it for everything about an Enrollment
     * except reading content: progress, the refund offer, the welcome page,
     * the module's lesson list. Staff count only with their own Enrollment.
     */
    isEnrolled(viewer: Viewer, courseId: number): boolean {
      return isEnrolled(decide(database, viewer, courseId));
    },

    /**
     * Throws unless the Viewer has an Enrollment in this course, ignoring
     * PPP: rating the course. Staff need an Enrollment of their own.
     */
    requireEnrollment(viewer: Viewer, courseId: number): EnrollmentGrant {
      return enrollmentGrantOrThrow(decide(database, viewer, courseId));
    },

    /**
     * Throws unless the Viewer may read the course's content: lesson body,
     * video, quiz, comments, Bookmarks, Notes, progress and watch time.
     */
    requireContent(viewer: Viewer, courseId: number): ContentGrant {
      return contentGrantOrThrow(decide(database, viewer, courseId));
    },

    /**
     * Throws unless the Viewer is staff of the course: its owning Instructor
     * or a Platform Admin. Use on every instructor page of a course.
     */
    requireStaff(viewer: Viewer, courseId: number): StaffGrant {
      return staffGrantOrThrow(decideStaff(database, viewer, courseId));
    },

    /**
     * Throws 401 unless someone is signed in (an id with no user behind it
     * counts as signed out): pages about the Viewer's own things.
     */
    requireSignedIn(viewer: Viewer): SignedInGrant {
      return signedInGrantOrThrow(signedInUser(database, viewer));
    },

    /** Throws unless the Viewer is a Platform Admin: the admin pages. */
    requirePlatformAdmin(viewer: Viewer): SignedInGrant {
      return platformAdminGrantOrThrow(signedInUser(database, viewer));
    },

    /**
     * Throws unless the Viewer is an Instructor or a Platform Admin: the
     * instructor dashboard, analytics and questions pages.
     */
    requireInstructorOrPlatformAdmin(
      viewer: Viewer
    ): InstructorOrPlatformAdminGrant {
      return instructorOrPlatformAdminGrantOrThrow(
        signedInUser(database, viewer)
      );
    },

    /**
     * Throws unless the Viewer is an Instructor. Platform Admins are refused:
     * creating a course makes the creator its Instructor.
     */
    requireInstructor(viewer: Viewer): SignedInGrant {
      return instructorGrantOrThrow(signedInUser(database, viewer));
    },
  };
}

export type CourseAccess = ReturnType<typeof createCourseAccess>;

// Pure so a route importing this only for its loader doesn't pull the
// database into the client bundle (see `~/db`).
export const courseAccess = /* @__PURE__ */ createCourseAccess(db);
