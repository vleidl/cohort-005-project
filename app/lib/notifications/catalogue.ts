import { z } from "zod";
import { NotificationKind } from "~/db/schema";
import { formatPrice } from "~/lib/utils";

// ─── The kind catalogue ───
// Everything Cadence knows about each Notification kind lives here, in code,
// not in columns: whether it is Important, how its email copy behaves, the
// preference topic and switch label, and how to render it. Reclassifying a
// kind here changes existing Notifications of that kind too.
//
// Adding a kind's trigger means: give it a data shape in NotificationDataByKind
// and a renderer in RENDERERS. A kind without a renderer cannot be created.

/** The preference a kind is switched by: its own kind, or all Nudges at once. */
export type NotificationTopic = NotificationKind | "nudges";

export type KindInfo = {
  /** Asks its recipient to act, or changes their money or access. */
  important: boolean;
  /** Shown with a Nudge tag rather than an Important one. */
  nudge: boolean;
  /** Whether the email copy is on until the recipient switches it off. */
  emailByDefault: boolean;
  /** Emailed whatever the recipient's settings are. */
  alwaysEmailed: boolean;
  topic: NotificationTopic;
  /** Completes "Stop emailing me about …" and labels the Settings switch. */
  switchLabel: string;
};

function important(switchLabel: string, kind: NotificationKind): KindInfo {
  return {
    important: true,
    nudge: false,
    emailByDefault: true,
    alwaysEmailed: false,
    topic: kind,
    switchLabel,
  };
}

function informational(switchLabel: string, kind: NotificationKind): KindInfo {
  return {
    important: false,
    nudge: false,
    emailByDefault: false,
    alwaysEmailed: false,
    topic: kind,
    switchLabel,
  };
}

function alwaysEmailed(switchLabel: string, kind: NotificationKind): KindInfo {
  return { ...important(switchLabel, kind), alwaysEmailed: true };
}

const NUDGE: KindInfo = {
  important: false,
  nudge: true,
  emailByDefault: true,
  alwaysEmailed: false,
  topic: "nudges",
  switchLabel: "nudges",
};

const K = NotificationKind;

export const KINDS: Record<NotificationKind, KindInfo> = {
  [K.CommentReply]: important("replies to my comments", K.CommentReply),
  [K.FirstLessonVideo]: informational(
    "new videos in my courses",
    K.FirstLessonVideo
  ),
  [K.CourseArchived]: important("archived courses", K.CourseArchived),
  [K.RefundRequestApproved]: alwaysEmailed(
    "approved refund requests",
    K.RefundRequestApproved
  ),
  [K.RefundRequestDeclined]: alwaysEmailed(
    "declined refund requests",
    K.RefundRequestDeclined
  ),
  [K.NewQuestion]: important("new questions on my lessons", K.NewQuestion),
  [K.FirstCourseRating]: informational(
    "first ratings on my courses",
    K.FirstCourseRating
  ),
  [K.CourseArchivedByPlatformAdmin]: important(
    "my courses being archived by Cadence",
    K.CourseArchivedByPlatformAdmin
  ),
  [K.NewOpenRefundRequest]: important(
    "new refund requests",
    K.NewOpenRefundRequest
  ),
  [K.SeatClaimed]: informational("seats being claimed", K.SeatClaimed),
  [K.LastUnclaimedSeatClaimed]: important(
    "running out of seats",
    K.LastUnclaimedSeatClaimed
  ),
  [K.NudgeNotStarted]: NUDGE,
  [K.NudgeStalled]: NUDGE,
};

// ─── Data shapes ───
// The display values captured when a Notification is created, so it still
// describes what happened after its subject is renamed or deleted. Unread
// Notifications are kept forever, so a renderer must cope with every shape a
// kind has ever had: only ever add optional fields, and give them a fallback.

const purchaseKindSchema = z.enum(["individual_purchase", "team_licence"]);

const newOpenRefundRequestSchema = z.object({
  buyerName: z.string(),
  /** Integer cents (docs/adr/0005). */
  amountPaid: z.number().int(),
  courseTitle: z.string(),
  purchaseKind: purchaseKindSchema,
});

const refundRequestApprovedSchema = z.discriminatedUnion("purchaseKind", [
  z.object({
    purchaseKind: z.literal("individual_purchase"),
    courseTitle: z.string(),
    courseSlug: z.string(),
    /** Integer cents (docs/adr/0005). */
    amountRefunded: z.number().int(),
  }),
  z.object({
    purchaseKind: z.literal("team_licence"),
    courseTitle: z.string(),
    courseSlug: z.string(),
    /** Integer cents (docs/adr/0005). */
    amountRefunded: z.number().int(),
    /** The Seats that can no longer be claimed. */
    unclaimedSeatCount: z.number().int(),
  }),
]);

const refundRequestDeclinedSchema = z.object({
  purchaseKind: purchaseKindSchema,
  courseTitle: z.string(),
  courseSlug: z.string(),
  /** The Platform Admin's note to the buyer. */
  decisionNote: z.string().nullable(),
});

export type NotificationDataByKind = {
  [K.NewOpenRefundRequest]: z.infer<typeof newOpenRefundRequestSchema>;
  [K.RefundRequestApproved]: z.infer<typeof refundRequestApprovedSchema>;
  [K.RefundRequestDeclined]: z.infer<typeof refundRequestDeclinedSchema>;
};

/** The kinds that can be created so far. */
export type CreatableKind = keyof NotificationDataByKind;

// ─── Rendering ───

/** A run of in-app text. Names and titles are bold. */
export type TextSegment = { text: string; bold?: boolean };

export type RenderedNotification = {
  /** The "Plain report" sentence: who did what, and where. */
  text: TextSegment[];
  /** The label of the row's primary action. */
  actionLabel: string;
  /** Where the Notification takes its recipient. */
  link: string;
  /**
   * The email body's first line: the same sentence as `text`, with full
   * context. Defaults to `text` as plain text. Never quote anyone's words.
   */
  emailSentence?: string;
  /** At most one extra line in the email body, after the sentence. */
  emailExtraLine?: string;
};

type Renderer = (data: unknown) => RenderedNotification;

const PURCHASE_KIND_LABELS: Record<z.infer<typeof purchaseKindSchema>, string> =
  {
    individual_purchase: "Individual Purchase",
    team_licence: "Team Licence",
  };

const RENDERERS: Partial<Record<NotificationKind, Renderer>> &
  Record<CreatableKind, Renderer> = {
  [K.NewOpenRefundRequest]: (raw) => {
    const link = "/admin/refunds?status=open";
    const parsed = newOpenRefundRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "Someone asked for a refund" }],
        actionLabel: "Decide",
        link,
      };
    }
    const data = parsed.data;
    return {
      text: [
        { text: data.buyerName, bold: true },
        { text: ` asked for a ${formatPrice(data.amountPaid)} refund for ` },
        { text: data.courseTitle, bold: true },
        { text: ` (${PURCHASE_KIND_LABELS[data.purchaseKind]})` },
      ],
      actionLabel: "Decide",
      link,
    };
  },

  [K.RefundRequestApproved]: (raw) => {
    const parsed = refundRequestApprovedSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "Your refund request was approved" }],
        actionLabel: "View",
        link: "/settings",
      };
    }
    const data = parsed.data;
    const moneyLine = `We'll send your ${formatPrice(data.amountRefunded)} back to the way you paid. It can take a few days to show in your account.`;

    if (data.purchaseKind === "team_licence") {
      const seats =
        data.unclaimedSeatCount === 1
          ? "its 1 Unclaimed Seat can"
          : `its ${data.unclaimedSeatCount} Unclaimed Seats can`;
      return {
        ...refundDecisionRow(data, "approved"),
        emailExtraLine: `${moneyLine} The Team Licence has ended, and ${seats} no longer be claimed.`,
      };
    }

    return {
      ...refundDecisionRow(data, "approved"),
      emailExtraLine: `${moneyLine} You no longer have access to the course.`,
    };
  },

  [K.RefundRequestDeclined]: (raw) => {
    const parsed = refundRequestDeclinedSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "Your refund request was declined" }],
        actionLabel: "View",
        link: "/settings",
      };
    }
    const data = parsed.data;
    const row = refundDecisionRow(data, "declined");
    const stillHave =
      data.purchaseKind === "team_licence"
        ? "You still have the Team Licence."
        : "You still have the course.";
    return {
      ...row,
      emailSentence: `${row.emailSentence} ${stillHave}`,
      emailExtraLine: data.decisionNote
        ? `Reason: ${data.decisionNote}`
        : undefined,
    };
  },
};

/** "Your refund request for <course> was <decision>", shared by both decisions. */
function refundDecisionRow(
  data: {
    purchaseKind: z.infer<typeof purchaseKindSchema>;
    courseTitle: string;
    courseSlug: string;
  },
  decision: "approved" | "declined"
): RenderedNotification & { emailSentence: string } {
  if (data.purchaseKind === "team_licence") {
    return {
      text: [
        { text: "Your refund request for the " },
        { text: data.courseTitle, bold: true },
        { text: ` Team Licence was ${decision}` },
      ],
      emailSentence: `Your refund request for the "${data.courseTitle}" Team Licence was ${decision}.`,
      actionLabel: "View team",
      link: "/team",
    };
  }
  return {
    text: [
      { text: "Your refund request for " },
      { text: data.courseTitle, bold: true },
      { text: ` was ${decision}` },
    ],
    emailSentence: `Your refund request for "${data.courseTitle}" was ${decision}.`,
    actionLabel: "View course",
    link: `/courses/${data.courseSlug}`,
  };
}

export function renderNotification(
  kind: NotificationKind,
  data: unknown
): RenderedNotification {
  const render = RENDERERS[kind];
  if (render) return render(data);
  // Only reachable for a kind stored by a newer version of Cadence.
  return { text: [{ text: "You have a new Notification" }], actionLabel: "Open", link: "/" };
}
