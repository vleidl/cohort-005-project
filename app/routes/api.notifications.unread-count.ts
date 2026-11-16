import { data } from "react-router";
import type { Route } from "./+types/api.notifications.unread-count";
import { getCurrentUserId } from "~/lib/session";
import { db } from "~/db";
import { countUnread } from "~/lib/notifications/notifications.server";

// Polled by the bell so its number stays fresh without rerunning the app
// layout's loader. Keep it this small: it runs every few seconds per tab.

export async function loader({ request }: Route.LoaderArgs) {
  const currentUserId = await getCurrentUserId(request);
  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to see Notifications.", {
      status: 401,
    });
  }
  return { count: countUnread(db, currentUserId) };
}
