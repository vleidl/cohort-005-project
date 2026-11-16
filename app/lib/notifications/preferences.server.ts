import { and, eq } from "drizzle-orm";
import {
  NotificationKind,
  notificationPreferences,
  teamMembers,
  TeamMemberRole,
  UserRole,
  users,
} from "~/db/schema";
import { KINDS, type NotificationTopic } from "./catalogue";
import type { Queryable } from "./notifications.server";

// ─── Notification preferences ───
// A person's email switches, one per preference topic: an email-switchable
// kind, or `nudges` (both Channels, both Nudge kinds). Defaults come from the
// kind catalogue; a row is stored only where a switch differs from its
// default. Changes apply from then on: the outbox checks them when it queues
// and again when it sends.

const K = NotificationKind;

/** Kinds every person can receive by role. Team Admins add TEAM_ADMIN_KINDS. */
const KINDS_BY_ROLE: Record<UserRole, NotificationKind[]> = {
  [UserRole.Student]: [
    K.CommentReply,
    K.FirstLessonVideo,
    K.CourseArchived,
    K.RefundRequestApproved,
    K.RefundRequestDeclined,
    K.NudgeNotStarted,
    K.NudgeStalled,
  ],
  [UserRole.Instructor]: [
    K.CommentReply,
    K.NewQuestion,
    K.FirstCourseRating,
    K.CourseArchivedByPlatformAdmin,
  ],
  [UserRole.Admin]: [K.CommentReply, K.NewOpenRefundRequest],
};

/** A Team Admin bought the Team Licence, so also hears its refund decisions. */
const TEAM_ADMIN_KINDS: NotificationKind[] = [
  K.RefundRequestApproved,
  K.RefundRequestDeclined,
  K.SeatClaimed,
  K.LastUnclaimedSeatClaimed,
];

/** Every topic a switch exists for, with whether it is on by default. */
function topicInfo(topic: NotificationTopic) {
  if (topic === "nudges") return { onByDefault: true, alwaysOn: false };
  const info = KINDS[topic];
  return {
    onByDefault: info.emailByDefault || info.alwaysEmailed,
    alwaysOn: info.alwaysEmailed,
  };
}

/** Whether a topic can be switched off at all (always-emailed kinds can't). */
export function isSwitchableTopic(topic: NotificationTopic): boolean {
  return !topicInfo(topic).alwaysOn;
}

/** Whether a person's switch for a topic is on: their override, or its default. */
export function isTopicOn(
  db: Queryable,
  userId: number,
  topic: NotificationTopic
): boolean {
  const { onByDefault, alwaysOn } = topicInfo(topic);
  if (alwaysOn) return true;
  const row = db
    .select({ enabled: notificationPreferences.enabled })
    .from(notificationPreferences)
    .where(
      and(
        eq(notificationPreferences.userId, userId),
        eq(notificationPreferences.topic, topic)
      )
    )
    .get();
  return row ? row.enabled : onByDefault;
}

/**
 * Whether the email copy of a kind is wanted by its recipient right now.
 * Always-emailed kinds are always wanted.
 */
export function isEmailWanted(
  db: Queryable,
  userId: number,
  kind: NotificationKind
): boolean {
  return isTopicOn(db, userId, KINDS[kind].topic);
}

/**
 * Sets a person's switch for a topic. Setting it to what it already is
 * changes nothing. Throws for an always-emailed kind, which can't be switched.
 */
export function setTopic(
  db: Queryable,
  userId: number,
  topic: NotificationTopic,
  on: boolean
): void {
  const { onByDefault, alwaysOn } = topicInfo(topic);
  if (alwaysOn) {
    throw new Error(`The "${topic}" email can't be switched off.`);
  }

  if (on === onByDefault) {
    db.delete(notificationPreferences)
      .where(
        and(
          eq(notificationPreferences.userId, userId),
          eq(notificationPreferences.topic, topic)
        )
      )
      .run();
    return;
  }

  db.insert(notificationPreferences)
    .values({ userId, topic, enabled: on })
    .onConflictDoUpdate({
      target: [notificationPreferences.userId, notificationPreferences.topic],
      set: { enabled: on },
    })
    .run();
}

/** The kinds a person can receive, in catalogue order. Only Students get Nudges. */
export function receivableKinds(
  db: Queryable,
  userId: number
): NotificationKind[] {
  const user = db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!user) return [];

  const kinds = new Set(KINDS_BY_ROLE[user.role]);
  const teamAdmin = db
    .select({ id: teamMembers.id })
    .from(teamMembers)
    .where(
      and(
        eq(teamMembers.userId, userId),
        eq(teamMembers.role, TeamMemberRole.Admin)
      )
    )
    .get();
  if (teamAdmin) for (const kind of TEAM_ADMIN_KINDS) kinds.add(kind);

  return Object.values(NotificationKind).filter((kind) => kinds.has(kind));
}

export type EmailSwitch = {
  topic: NotificationTopic;
  /** Completes "Stop emailing me about …". */
  label: string;
  on: boolean;
  /** Always emailed: shown on and greyed out. */
  locked: boolean;
  /** Switches the kinds off in the app too, not just by email: Nudges. */
  bothChannels: boolean;
};

/**
 * The switches for the kinds a person can receive, defaults merged with their
 * overrides, in catalogue order. One switch per topic: both Nudge kinds share
 * the Nudges switch.
 */
export function listEmailSwitches(
  db: Queryable,
  userId: number
): EmailSwitch[] {
  const switches = new Map<NotificationTopic, EmailSwitch>();
  for (const kind of receivableKinds(db, userId)) {
    const info = KINDS[kind];
    if (switches.has(info.topic)) continue;
    switches.set(info.topic, {
      topic: info.topic,
      label: info.switchLabel,
      on: isTopicOn(db, userId, info.topic),
      locked: info.alwaysEmailed,
      bothChannels: info.topic === "nudges",
    });
  }
  return [...switches.values()];
}

/**
 * Flips one of the switches a person sees on Settings. False, changing
 * nothing, when the topic isn't one of their switches or is locked on.
 */
export function setEmailSwitch(
  db: Queryable,
  userId: number,
  topic: NotificationTopic,
  on: boolean
): boolean {
  const shown = listEmailSwitches(db, userId).some(
    (emailSwitch) => emailSwitch.topic === topic && !emailSwitch.locked
  );
  if (!shown) return false;
  setTopic(db, userId, topic, on);
  return true;
}
