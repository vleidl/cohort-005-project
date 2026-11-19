import { db } from "~/db";
import type { Viewer } from "~/modules/viewer/index.server";
import { decide, type CourseAccessDecision, type Db } from "./lib/decide";
import { contentGrantOrThrow, type ContentGrant } from "./lib/guards";

export type { Course, CourseAccessDecision } from "./lib/decide";
export type { ContentGrant } from "./lib/guards";

/**
 * Course Access bound to a database: what a Viewer may do on a course. Read
 * only; it never writes. The app uses `courseAccess`; tests build their own
 * against a test database.
 *
 * Two layers:
 * - `decide` answers with one typed decision and never throws on a denial.
 *   Use it when a denial still renders something (the lesson paywall).
 * - `require*` guards are built on it and throw the React Router `data()`
 *   response for a denial (401, 403, 404). On success they return the course,
 *   so routes don't load it again.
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
  };
}

export type CourseAccess = ReturnType<typeof createCourseAccess>;

// Pure so a route importing this only for its loader doesn't pull the
// database into the client bundle (see `~/db`).
export const courseAccess = /* @__PURE__ */ createCourseAccess(db);
