import { data } from "react-router";
import type { Route } from "./+types/api.notifications.sweep";
import { db } from "~/db";
import { defaultTransport } from "~/lib/mailer.server";
import {
  isAuthorizedSweep,
  runSweep,
  SWEEP_SECRET_ENV,
} from "~/lib/notifications/sweep.server";

// The Notifications sweep, for any external cron to POST to with
// `Authorization: Bearer $NOTIFICATIONS_SWEEP_SECRET`. Safe to call twice or
// late. See app/lib/notifications/sweep.server.ts for what it does.

export async function action({ request }: Route.ActionArgs) {
  if (
    !isAuthorizedSweep(
      request.headers.get("Authorization"),
      process.env[SWEEP_SECRET_ENV]
    )
  ) {
    throw data("Unauthorized", { status: 401 });
  }

  return runSweep(db, new Date(), defaultTransport());
}
