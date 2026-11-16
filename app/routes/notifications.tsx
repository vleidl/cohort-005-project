import { useEffect, useState } from "react";
import { data, isRouteErrorResponse, Link, useFetcher } from "react-router";
import { z } from "zod";
import { AlertTriangle, Check, ChevronRight } from "lucide-react";
import type { Route } from "./+types/notifications";
import { getCurrentUserId } from "~/lib/session";
import { db } from "~/db";
import {
  listNotifications,
  type NotificationView,
} from "~/lib/notifications/notifications.server";
import { groupByDay } from "~/lib/notifications/day-groups";
import { KindTag, NotificationText } from "~/components/notification-bell";
import { Button } from "~/components/ui/button";
import { cn, formatRelativeTime } from "~/lib/utils";

// The Notifications page: a person's full history, reached only from the
// bell's "See all" footer. It works the same for every role. Opening it marks
// nothing read; the row's action button and tick post to the same route as the
// bell's popup.

const NOTIFICATIONS_URL = "/api/notifications";

const TABS = [
  { key: "needs-action", label: "Needs action" },
  { key: "all", label: "All" },
] as const;

const tabSchema = z.enum(["needs-action", "all"]).catch("needs-action");

export function meta() {
  return [{ title: "Notifications — Cadence" }];
}

export async function loader({ request, url }: Route.LoaderArgs) {
  const currentUserId = await getCurrentUserId(request);
  if (!currentUserId) {
    throw data("Select a user from the DevUI panel to see Notifications.", {
      status: 401,
    });
  }

  const tab = tabSchema.parse(url.searchParams.get("tab"));
  const filter = tab === "all" ? "all" : "important";

  return { tab, notifications: listNotifications(db, currentUserId, filter) };
}

export default function NotificationsPage({
  loaderData,
}: Route.ComponentProps) {
  const { tab, notifications } = loaderData;
  const markAll = useFetcher();

  return (
    <div className="mx-auto max-w-3xl p-6 lg:p-8">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold">Notifications</h1>
          <p className="text-sm text-muted-foreground">
            Notifications older than 90 days are cleared.{" "}
            <Link
              to="/settings#notifications"
              className="underline hover:text-foreground"
            >
              Notification settings
            </Link>
          </p>
        </div>
        <markAll.Form method="post" action={NOTIFICATIONS_URL}>
          <Button
            type="submit"
            name="intent"
            value="read-all"
            variant="outline"
            size="sm"
          >
            <Check className="size-4" /> Mark all as read
          </Button>
        </markAll.Form>
      </div>

      <nav className="mb-4 flex gap-1 border-b">
        {TABS.map(({ key, label }) => (
          <Link
            key={key}
            to={key === "needs-action" ? "?" : `?tab=${key}`}
            className={cn(
              "-mb-px border-b-2 px-4 py-2 text-sm font-medium",
              tab === key
                ? "border-primary"
                : "border-transparent text-muted-foreground hover:text-foreground"
            )}
          >
            {label}
          </Link>
        ))}
      </nav>

      {notifications.length === 0 ? (
        <p className="py-12 text-center text-muted-foreground">
          {tab === "all" ? "No Notifications yet." : "Nothing needs action."}
        </p>
      ) : (
        <GroupedNotifications notifications={notifications} />
      )}
    </div>
  );
}

/**
 * Groups by the person's local calendar day, which only the browser knows: the
 * server render and first paint show one ungrouped list, so hydration matches.
 */
function GroupedNotifications({
  notifications,
}: {
  notifications: NotificationView[];
}) {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);

  const groups =
    now === null
      ? [{ label: null, items: notifications }]
      : groupByDay(notifications, now);

  return (
    <>
      {groups.map((group) => (
        <section key={group.label ?? "all"} className="mb-6">
          {group.label && (
            <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
              {group.label}
            </h2>
          )}
          <ul className="divide-y rounded-lg border">
            {group.items.map((notification) => (
              <NotificationRow
                key={notification.id}
                notification={notification}
              />
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

/**
 * The action button marks the Notification read and goes to its link (the
 * action redirects); the tick marks it read and stays on the page.
 */
function NotificationRow({ notification }: { notification: NotificationView }) {
  const open = useFetcher();
  const tick = useFetcher();
  const unread = notification.readAt === null;

  return (
    <li className={cn("flex items-center gap-4 p-4", unread && "bg-primary/5")}>
      <span
        className={cn(
          "size-2 shrink-0 rounded-full",
          unread ? "bg-primary" : "bg-transparent"
        )}
      />
      <div className="flex-1">
        <div className={cn("text-sm", !unread && "text-muted-foreground")}>
          <NotificationText notification={notification} />
        </div>
        <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
          <span suppressHydrationWarning>
            {formatRelativeTime(notification.createdAt)}
          </span>
          <KindTag notification={notification} />
        </div>
      </div>
      {unread && (
        <tick.Form method="post" action={NOTIFICATIONS_URL}>
          <input type="hidden" name="notificationId" value={notification.id} />
          <button
            type="submit"
            name="intent"
            value="read"
            title="Mark as read"
            aria-label="Mark as read"
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Check className="size-4" />
          </button>
        </tick.Form>
      )}
      <open.Form method="post" action={NOTIFICATIONS_URL}>
        <input type="hidden" name="notificationId" value={notification.id} />
        <Button type="submit" name="intent" value="open" size="sm">
          {notification.actionLabel} <ChevronRight className="size-4" />
        </Button>
      </open.Form>
    </li>
  );
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let title = "Something went wrong";
  let message = "An unexpected error occurred.";

  if (isRouteErrorResponse(error)) {
    if (error.status === 401) {
      title = "Sign in required";
      message =
        typeof error.data === "string"
          ? error.data
          : "Please select a user from the DevUI panel.";
    } else {
      title = `Error ${error.status}`;
      message = typeof error.data === "string" ? error.data : error.statusText;
    }
  }

  return (
    <div className="flex min-h-[50vh] items-center justify-center p-6">
      <div className="text-center">
        <AlertTriangle className="mx-auto mb-4 size-12 text-muted-foreground" />
        <h1 className="mb-2 text-2xl font-bold">{title}</h1>
        <p className="mb-6 text-muted-foreground">{message}</p>
        <Link to="/">
          <Button>Go Home</Button>
        </Link>
      </div>
    </div>
  );
}
