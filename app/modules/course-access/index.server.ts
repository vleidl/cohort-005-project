import { db } from "~/db";
import type { Viewer } from "~/modules/viewer/index.server";
import {
  decide,
  signedInUser,
  type CourseAccessDecision,
  type Db,
} from "./lib/decide";
import {
  contentGrantOrThrow,
  instructorOrAdminOrThrow,
  instructorOrThrow,
  platformAdminOrThrow,
  staffGrantOrThrow,
  type ContentGrant,
  type StaffGrant,
} from "./lib/guards";

export type { Course, CourseAccessDecision } from "./lib/decide";
export type { ContentGrant, StaffGrant } from "./lib/guards";

/**
 * Course Access bound to a database: what a Viewer may do on a course. Read
 * only; it never writes. The app uses `courseAccess`; tests build their own
 * against a test database.
 *
 * Two layers:
 * - `decide` answers with one typed decision and never throws on a denial.
 *   Use it when a denial still renders something (the lesson paywall).
 * - `require*` guards are built on it and throw the React Router `data()`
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
      return staffGrantOrThrow(decide(database, viewer, courseId));
    },

    /** Throws unless the Viewer is a Platform Admin: the admin pages. */
    requirePlatformAdmin(viewer: Viewer): { userId: number } {
      return platformAdminOrThrow(signedInUser(database, viewer));
    },

    /**
     * Throws unless the Viewer is an Instructor or a Platform Admin: the
     * instructor dashboard, analytics and questions pages.
     */
    requireInstructorOrAdmin(viewer: Viewer): {
      userId: number;
      isAdmin: boolean;
    } {
      return instructorOrAdminOrThrow(signedInUser(database, viewer));
    },

    /**
     * Throws unless the Viewer is an Instructor. Platform Admins are refused:
     * creating a course makes the creator its Instructor.
     */
    requireInstructor(viewer: Viewer): { userId: number } {
      return instructorOrThrow(signedInUser(database, viewer));
    },
  };
}

export type CourseAccess = ReturnType<typeof createCourseAccess>;

// Pure so a route importing this only for its loader doesn't pull the
// database into the client bundle (see `~/db`).
export const courseAccess = /* @__PURE__ */ createCourseAccess(db);
