import { data } from "react-router";
import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Route } from "./+types/api.video-tracking";
import { parseJsonBody } from "~/lib/validation";
import { db } from "~/db";
import { lessons, modules, videoWatchEvents } from "~/db/schema";
import { getViewer } from "~/modules/viewer/index.server";
import { courseAccess } from "~/modules/course-access/index.server";

const videoTrackingSchema = z.object({
  courseId: z.number().int(),
  lessonId: z.number().int(),
  eventType: z.string(),
  positionSeconds: z.number(),
});

function getLessonCourseId(lessonId: number) {
  return db
    .select({ courseId: modules.courseId })
    .from(lessons)
    .innerJoin(modules, eq(lessons.moduleId, modules.id))
    .where(eq(lessons.id, lessonId))
    .get()?.courseId;
}

export async function action({ request }: Route.ActionArgs) {
  const viewer = await getViewer(request);

  const parsed = await parseJsonBody(request, videoTrackingSchema);
  if (!parsed.success) {
    throw data("Invalid parameters", { status: 400 });
  }

  const { courseId, lessonId, eventType, positionSeconds } = parsed.data;

  // Watch time is content: it needs Course Access to the lesson's own course.
  if (getLessonCourseId(lessonId) !== courseId) {
    throw data("Lesson not found in this course", { status: 404 });
  }
  const { userId } = courseAccess.requireContent(viewer, courseId);

  db.insert(videoWatchEvents)
    .values({ userId, lessonId, eventType, positionSeconds })
    .run();

  return { success: true };
}
