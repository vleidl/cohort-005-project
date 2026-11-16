import { data, redirect } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/notifications.$notificationId.open";
import { getCurrentUserId } from "~/lib/session";
import { parseParams } from "~/lib/validation";
import { db } from "~/db";
import { markRead } from "~/lib/notifications/notifications.server";

// Where the link in a Notification's email copy goes: marks it read for its
// signed-in recipient, then redirects to where it leads. Someone who isn't
// signed in is sent to log in first and brought back here.

const paramsSchema = z.object({
  notificationId: z.coerce.number().int(),
});

export async function loader({ params, request, url }: Route.LoaderArgs) {
  const { notificationId } = parseParams(params, paramsSchema);

  const currentUserId = await getCurrentUserId(request);
  if (!currentUserId) {
    throw redirect(`/login?redirectTo=${encodeURIComponent(url.pathname)}`);
  }

  const result = markRead(db, notificationId, currentUserId, new Date());
  if (!result.ok) {
    throw data("Notification not found.", { status: 404 });
  }

  throw redirect(result.link);
}
