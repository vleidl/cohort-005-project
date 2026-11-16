import {
  and,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lt,
  sql,
} from "drizzle-orm";
import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import * as schema from "~/db/schema";
import {
  notifications,
  type NotificationKind,
  type NotificationSubjectType,
} from "~/db/schema";
import {
  KINDS,
  renderNotification,
  type CreatableKind,
  type NotificationDataByKind,
  type RenderedNotification,
} from "./catalogue";
import { queueEmailCopy } from "./outbox.server";

// ─── Notifications ───
// The one module that owns Notifications: creating them, reading them for
// their recipient, and marking them read. See GLOSSARY.md (Notifications) and
// ./catalogue.ts for what each kind means and how it is shown.
//
// Every function takes the database first (or the caller's transaction), and
// `now` where time matters, so tests can hand in an in-memory database and a
// fixed clock. Uses positional parameters (project convention).

export type Db = BetterSQLite3Database<typeof schema>;
type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];
export type Queryable = Db | Tx;

export type NotificationSubject = {
  type: NotificationSubjectType;
  id: number;
};

export type NewNotification<K extends CreatableKind = CreatableKind> = {
  recipientUserId: number;
  kind: K;
  data: NotificationDataByKind[K];
  subject: NotificationSubject;
};

/**
 * Records a Notification for one recipient. Pass the transaction the
 * triggering write is in, so the Notification exists exactly when the
 * happening it describes does. Queues its email copy in the same write when
 * one is due (see ./outbox.server.ts); call `drainOutboxInBackground` once
 * the transaction has committed.
 */
export function createNotification<K extends CreatableKind>(
  db: Queryable,
  notification: NewNotification<K>,
  now: Date
): number {
  const row = db
    .insert(notifications)
    .values({
      kind: notification.kind,
      recipientUserId: notification.recipientUserId,
      data: notification.data,
      subjectType: notification.subject.type,
      subjectId: notification.subject.id,
      createdAt: now.toISOString(),
    })
    .returning({ id: notifications.id })
    .get();
  queueEmailCopy(
    db,
    row.id,
    notification.kind,
    notification.recipientUserId,
    now
  );
  return row.id;
}

/** How many of a person's Notifications are unread: the bell's number. */
export function countUnread(db: Queryable, recipientUserId: number): number {
  const result = db
    .select({ count: sql<number>`count(*)` })
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientUserId, recipientUserId),
        isNull(notifications.readAt)
      )
    )
    .get();
  return result?.count ?? 0;
}

/** A Notification as its recipient sees it. */
export type NotificationView = RenderedNotification & {
  id: number;
  kind: NotificationKind;
  important: boolean;
  nudge: boolean;
  createdAt: string;
  readAt: string | null;
};

function toView(row: typeof notifications.$inferSelect): NotificationView {
  const info = KINDS[row.kind];
  return {
    id: row.id,
    kind: row.kind,
    important: info.important,
    nudge: info.nudge,
    createdAt: row.createdAt,
    readAt: row.readAt,
    ...renderNotification(row.kind, row.data),
  };
}

/** A person's unread Notifications, newest first: the bell's popup. */
export function listUnread(
  db: Queryable,
  recipientUserId: number
): NotificationView[] {
  return db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientUserId, recipientUserId),
        isNull(notifications.readAt)
      )
    )
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .all()
    .map(toView);
}

/** Which of a person's Notifications to list: all, or the Important ones. */
export type NotificationFilter = "all" | "important";

const IMPORTANT_KINDS = (Object.keys(KINDS) as NotificationKind[]).filter(
  (kind) => KINDS[kind].important
);

/**
 * A person's Notifications, read and unread, newest first: the Notifications
 * page. "important" is its "Needs action" tab. Listing marks nothing read.
 */
export function listNotifications(
  db: Queryable,
  recipientUserId: number,
  filter: NotificationFilter
): NotificationView[] {
  return db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.recipientUserId, recipientUserId),
        filter === "important"
          ? inArray(notifications.kind, IMPORTANT_KINDS)
          : undefined
      )
    )
    .orderBy(desc(notifications.createdAt), desc(notifications.id))
    .all()
    .map(toView);
}

/** How many Notifications a person has, read or not: "See all (n)". */
export function countAll(db: Queryable, recipientUserId: number): number {
  const result = db
    .select({ count: sql<number>`count(*)` })
    .from(notifications)
    .where(eq(notifications.recipientUserId, recipientUserId))
    .get();
  return result?.count ?? 0;
}

export type MarkReadResult = { ok: true; link: string } | { ok: false };

/**
 * Marks one Notification read, and says where it leads. Only its recipient
 * may: anyone else is told it doesn't exist. Marking a read Notification
 * again keeps its first read time.
 */
export function markRead(
  db: Queryable,
  notificationId: number,
  recipientUserId: number,
  now: Date
): MarkReadResult {
  const row = db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.id, notificationId),
        eq(notifications.recipientUserId, recipientUserId)
      )
    )
    .get();

  if (!row) return { ok: false };

  if (row.readAt === null) {
    db.update(notifications)
      .set({ readAt: now.toISOString() })
      .where(eq(notifications.id, row.id))
      .run();
  }

  return { ok: true, link: renderNotification(row.kind, row.data).link };
}

/** Marks every unread Notification of one person read. */
export function markAllRead(
  db: Queryable,
  recipientUserId: number,
  now: Date
): void {
  db.update(notifications)
    .set({ readAt: now.toISOString() })
    .where(
      and(
        eq(notifications.recipientUserId, recipientUserId),
        isNull(notifications.readAt)
      )
    )
    .run();
}

/** How long a read Notification is kept, counted from when it was created. */
export const READ_NOTIFICATION_RETENTION_DAYS = 90;

const DAY = 24 * 60 * 60 * 1000;

/**
 * Deletes every read Notification created more than 90 days before `now`.
 * Unread ones are kept whatever their age. Their email copies go with them
 * (the outbox cascades). Returns how many were deleted.
 */
export function clearOldReadNotifications(db: Queryable, now: Date): number {
  const cutoff = new Date(
    now.getTime() - READ_NOTIFICATION_RETENTION_DAYS * DAY
  ).toISOString();
  return db
    .delete(notifications)
    .where(
      and(isNotNull(notifications.readAt), lt(notifications.createdAt, cutoff))
    )
    .run().changes;
}

/**
 * Marks read every unread Notification of the given kinds about one subject,
 * for every recipient. Used once nobody needs to act on them any more, such
 * as when one Platform Admin decides a Refund Request the others were told
 * about.
 */
export function markReadBySubject(
  db: Queryable,
  kinds: NotificationKind[],
  subject: NotificationSubject,
  now: Date
): void {
  if (kinds.length === 0) return;

  db.update(notifications)
    .set({ readAt: now.toISOString() })
    .where(
      and(
        inArray(notifications.kind, kinds),
        eq(notifications.subjectType, subject.type),
        eq(notifications.subjectId, subject.id),
        isNull(notifications.readAt)
      )
    )
    .run();
}
