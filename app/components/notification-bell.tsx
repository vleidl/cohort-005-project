import { useEffect, useState } from "react";
import { Link, useFetcher } from "react-router";
import { Popover } from "radix-ui";
import { Bell, BellDot } from "lucide-react";
import { formatRelativeTime } from "~/lib/utils";
import type { NotificationView } from "~/lib/notifications/notifications.server";
import type { loader as listLoader } from "~/routes/api.notifications";
import type { loader as unreadCountLoader } from "~/routes/api.notifications.unread-count";

// The bell in the sidebar header, for every role. Its number starts from the
// app layout's loader and is kept fresh by polling the small unread-count
// route through a fetcher, which never reruns the layout's loader. The popup
// lists unread Notifications only, newest first; its footer opens the
// Notifications page, the only way in to it.

const POLL_INTERVAL_MS = 30_000;
const UNREAD_COUNT_URL = "/api/notifications/unread-count";
const NOTIFICATIONS_URL = "/api/notifications";
const NOTIFICATIONS_PAGE_URL = "/notifications";

export function NotificationBell({ unreadCount }: { unreadCount: number }) {
  const count = useFreshUnreadCount(unreadCount);
  const [open, setOpen] = useState(false);
  const list = useFetcher<typeof listLoader>();
  const markAll = useFetcher();

  // Load the list when the popup opens, and again whenever the count moves
  // while it is open.
  useEffect(() => {
    if (open) list.load(NOTIFICATIONS_URL);
    // `list` changes identity on every state change; depending on it would loop.
  }, [open, count]);

  const notifications = list.data?.notifications;
  const total = list.data?.total;

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          title="Notifications"
          aria-label={
            count > 0 ? `Notifications, ${count} unread` : "Notifications"
          }
          className="relative ml-auto rounded-md p-1.5 text-sidebar-foreground/70 transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground"
        >
          {count > 0 ? (
            <BellDot className="size-5" />
          ) : (
            <Bell className="size-5" />
          )}
          <UnreadBadge count={count} />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="right"
          align="start"
          sideOffset={12}
          className="z-50 flex max-h-[min(32rem,var(--radix-popover-content-available-height))] w-96 flex-col rounded-lg border bg-popover text-popover-foreground shadow-xl"
        >
          <div className="flex items-center justify-between border-b px-4 py-3">
            <span className="font-semibold">Notifications</span>
            <markAll.Form method="post" action={NOTIFICATIONS_URL}>
              <button
                type="submit"
                name="intent"
                value="read-all"
                disabled={count === 0}
                className="text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
              >
                Mark all as read
              </button>
            </markAll.Form>
          </div>
          <ul className="flex-1 overflow-y-auto">
            {notifications === undefined ? (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">
                Loading…
              </li>
            ) : notifications.length === 0 ? (
              <li className="px-4 py-8 text-center text-sm text-muted-foreground">
                You're all caught up.
              </li>
            ) : (
              notifications.map((notification) => (
                <NotificationRow
                  key={notification.id}
                  notification={notification}
                  onOpen={() => setOpen(false)}
                />
              ))
            )}
          </ul>
          <Link
            to={NOTIFICATIONS_PAGE_URL}
            onClick={() => setOpen(false)}
            className="border-t px-4 py-2.5 text-center text-sm font-medium text-primary hover:bg-accent"
          >
            See all Notifications{total === undefined ? "" : ` (${total})`}
          </Link>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/**
 * The freshest unread count: the layout's value whenever the layout loader
 * runs (navigations, actions), and the polled value in between.
 */
function useFreshUnreadCount(fromLayout: number) {
  const [count, setCount] = useState(fromLayout);
  const poll = useFetcher<typeof unreadCountLoader>();

  useEffect(() => setCount(fromLayout), [fromLayout]);

  useEffect(() => {
    if (poll.data) setCount(poll.data.count);
  }, [poll.data]);

  useEffect(() => {
    // Paused while the tab is hidden; catches up as soon as it is shown.
    function refresh() {
      if (document.visibilityState === "visible") poll.load(UNREAD_COUNT_URL);
    }
    const timer = window.setInterval(refresh, POLL_INTERVAL_MS);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
    // Subscribed once: re-subscribing on every fetcher state change would
    // reset the timer.
  }, []);

  return count;
}

function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="absolute -right-1.5 -top-1 inline-flex min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[11px] font-bold leading-5 text-white">
      {count > 9 ? "9+" : count}
    </span>
  );
}

export function KindTag({ notification }: { notification: NotificationView }) {
  if (notification.nudge) {
    return (
      <span className="rounded bg-sky-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-sky-800 dark:bg-sky-900 dark:text-sky-100">
        Nudge
      </span>
    );
  }
  if (notification.important) {
    return (
      <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-800 dark:bg-amber-900 dark:text-amber-100">
        Important
      </span>
    );
  }
  return null;
}

export function NotificationText({
  notification,
}: {
  notification: NotificationView;
}) {
  return (
    <>
      {notification.text.map((segment, i) =>
        segment.bold ? (
          <strong key={i} className="font-semibold">
            {segment.text}
          </strong>
        ) : (
          <span key={i}>{segment.text}</span>
        )
      )}
    </>
  );
}

/** Clicking a row marks it read and goes to its link (the action redirects). */
function NotificationRow({
  notification,
  onOpen,
}: {
  notification: NotificationView;
  onOpen: () => void;
}) {
  const open = useFetcher();
  return (
    <li>
      <open.Form method="post" action={NOTIFICATIONS_URL} onSubmit={onOpen}>
        <input type="hidden" name="notificationId" value={notification.id} />
        <button
          type="submit"
          name="intent"
          value="open"
          className="flex w-full gap-3 border-b bg-primary/5 px-4 py-3 text-left text-sm hover:bg-accent"
        >
          <span className="mt-1.5 size-2 shrink-0 rounded-full bg-primary" />
          <span className="flex-1">
            <span>
              <NotificationText notification={notification} />
            </span>
            <span className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <span suppressHydrationWarning>
                {formatRelativeTime(notification.createdAt)}
              </span>
              <KindTag notification={notification} />
            </span>
          </span>
        </button>
      </open.Form>
    </li>
  );
}
