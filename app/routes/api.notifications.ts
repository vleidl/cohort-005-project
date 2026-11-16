import { data, redirect } from "react-router";
import { z } from "zod";
import type { Route } from "./+types/api.notifications";
import { getCurrentUserId } from "~/lib/session";
import { parseFormData } from "~/lib/validation";
import { db } from "~/db";
import {
  countAll,
  listUnread,
  markAllRead,
  markRead,
} from "~/lib/notifications/notifications.server";

// The bell's popup: lists the signed-in person's unread Notifications, and
// marks them read, for the popup and the Notifications page alike. Only ever
// acts on the signed-in person's own Notifications.

const notificationActionSchema = z.discriminatedUnion("intent", [
  // Marks one read and goes to its link.
  z.object({
    intent: z.literal("open"),
    notificationId: z.coerce.number().int(),
  }),
  // Marks one read and stays put: the Notifications page's tick.
  z.object({
    intent: z.literal("read"),
    notificationId: z.coerce.number().int(),
  }),
  z.object({ intent: z.literal("read-all") }),
]);

async function requireUserId(request: Request) {
  const currentUserId = await getCurrentUserId(request);
  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to see Notifications.", {
      status: 401,
    });
  }
  return currentUserId;
}

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await requireUserId(request);
  return {
    notifications: listUnread(db, currentUserId),
    total: countAll(db, currentUserId),
  };
}

export async function action({ request }: Route.ActionArgs) {
  const currentUserId = await requireUserId(request);

  const parsed = parseFormData(
    await request.formData(),
    notificationActionSchema
  );
  if (!parsed.success) {
    throw data("Invalid input.", { status: 400 });
  }

  if (parsed.data.intent === "read-all") {
    markAllRead(db, currentUserId, new Date());
    return { ok: true };
  }

  const result = markRead(
    db,
    parsed.data.notificationId,
    currentUserId,
    new Date()
  );
  if (!result.ok) {
    throw data("Notification not found.", { status: 404 });
  }

  if (parsed.data.intent === "read") return { ok: true };

  return redirect(result.link);
}
