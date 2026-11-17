import { z } from "zod";
import { NotificationKind } from "~/db/schema";
import { MAX_RATING } from "~/lib/ratings";
import { formatPrice } from "~/lib/utils";
import { commentAnchor } from "~/lib/comments";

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

/** Parses a NotificationTopic from untrusted input. */
export const notificationTopicSchema = z.union([
  z.nativeEnum(NotificationKind),
  z.literal("nudges"),
]);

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

export const KINDS: Record<NotificationKind, KindInfo> = {
  [NotificationKind.CommentReply]: important(
    "replies to my comments",
    NotificationKind.CommentReply
  ),
  [NotificationKind.FirstLessonVideo]: informational(
    "new videos in my courses",
    NotificationKind.FirstLessonVideo
  ),
  [NotificationKind.CourseArchived]: important(
    "archived courses",
    NotificationKind.CourseArchived
  ),
  [NotificationKind.RefundRequestApproved]: alwaysEmailed(
    "approved refund requests",
    NotificationKind.RefundRequestApproved
  ),
  [NotificationKind.RefundRequestDeclined]: alwaysEmailed(
    "declined refund requests",
    NotificationKind.RefundRequestDeclined
  ),
  [NotificationKind.NewQuestion]: important(
    "new questions on my lessons",
    NotificationKind.NewQuestion
  ),
  [NotificationKind.FirstCourseRating]: informational(
    "first ratings on my courses",
    NotificationKind.FirstCourseRating
  ),
  [NotificationKind.CourseArchivedByPlatformAdmin]: important(
    "my courses being archived by Cadence",
    NotificationKind.CourseArchivedByPlatformAdmin
  ),
  [NotificationKind.NewOpenRefundRequest]: important(
    "new refund requests",
    NotificationKind.NewOpenRefundRequest
  ),
  [NotificationKind.SeatClaimed]: informational(
    "seats being claimed",
    NotificationKind.SeatClaimed
  ),
  [NotificationKind.LastUnclaimedSeatClaimed]: important(
    "running out of seats",
    NotificationKind.LastUnclaimedSeatClaimed
  ),
  [NotificationKind.NudgeNotStarted]: NUDGE,
  [NotificationKind.NudgeStalled]: NUDGE,
};
// ─── Preference topics ───
// What each switch a person can flip is like. Every kind is switched by its
// own topic, except the Nudge kinds, which share the one `nudges` topic.

export type TopicInfo = {
  /** Completes "Stop emailing me about …" and labels the Settings switch. */
  label: string;
  /** Whether the switch is on until the person changes it. */
  onByDefault: boolean;
  /** Always emailed: the switch can't be turned off. */
  alwaysOn: boolean;
  /** Switching it off stops the kinds in the app too, not just by email. */
  bothChannels: boolean;
  /** The words of the off-link in an email footer. */
  offLinkText: string;
};

function topicOf(info: KindInfo): TopicInfo {
  return {
    label: info.switchLabel,
    onByDefault: info.emailByDefault || info.alwaysEmailed,
    alwaysOn: info.alwaysEmailed,
    bothChannels: info.nudge,
    offLinkText: info.nudge
      ? `Stop sending me these ${info.switchLabel} (in the app too)`
      : `Stop emailing me about ${info.switchLabel}`,
  };
}

export const TOPICS: Record<NotificationTopic, TopicInfo> = {
  ...(Object.fromEntries(
    Object.values(NotificationKind).map((kind) => [kind, topicOf(KINDS[kind])])
  ) as Record<NotificationKind, TopicInfo>),
  nudges: topicOf(NUDGE),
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

const firstLessonVideoSchema = z.object({
  lessonId: z.number().int(),
  lessonTitle: z.string(),
  courseSlug: z.string(),
  courseTitle: z.string(),
});

const firstCourseRatingSchema = z.object({
  courseTitle: z.string(),
  /** Whole stars, MIN_RATING to MAX_RATING. */
  rating: z.number().int(),
});

const courseArchivedSchema = z.object({
  courseTitle: z.string(),
  courseSlug: z.string(),
});

const courseArchivedByPlatformAdminSchema = z.object({
  platformAdminName: z.string(),
  courseTitle: z.string(),
  courseId: z.number().int(),
});

const seatClaimedSchema = z.object({
  studentName: z.string(),
  courseTitle: z.string(),
  /** Claimed Seats on the Team Licence, this claim included. */
  claimedSeats: z.number().int(),
  totalSeats: z.number().int(),
});

const lastUnclaimedSeatClaimedSchema = z.object({
  courseTitle: z.string(),
  courseSlug: z.string(),
  totalSeats: z.number().int(),
});

const commentReplySchema = z.object({
  replierName: z.string(),
  lessonTitle: z.string(),
  courseSlug: z.string(),
  lessonId: z.number().int(),
  /** The Reply's own Comment id, for its anchor on the lesson page. */
  replyId: z.number().int(),
});

const newQuestionSchema = z.object({
  askerName: z.string(),
  lessonTitle: z.string(),
});

const nudgeNotStartedSchema = z.object({
  courseTitle: z.string(),
  courseSlug: z.string(),
  /** The first lesson in the course that has a video. */
  lessonId: z.number().int(),
});

const nudgeStalledSchema = z.object({
  courseTitle: z.string(),
  courseSlug: z.string(),
  /** The next lesson the Student hasn't completed. */
  lessonId: z.number().int(),
  /** Lessons completed, as a whole percentage of the course's lessons. */
  percentComplete: z.number().int(),
});

export type NotificationDataByKind = {
  [NotificationKind.NewOpenRefundRequest]: z.infer<
    typeof newOpenRefundRequestSchema
  >;
  [NotificationKind.RefundRequestApproved]: z.infer<
    typeof refundRequestApprovedSchema
  >;
  [NotificationKind.RefundRequestDeclined]: z.infer<
    typeof refundRequestDeclinedSchema
  >;
  [NotificationKind.FirstLessonVideo]: z.infer<typeof firstLessonVideoSchema>;
  [NotificationKind.FirstCourseRating]: z.infer<typeof firstCourseRatingSchema>;
  [NotificationKind.CourseArchived]: z.infer<typeof courseArchivedSchema>;
  [NotificationKind.CourseArchivedByPlatformAdmin]: z.infer<
    typeof courseArchivedByPlatformAdminSchema
  >;
  [NotificationKind.SeatClaimed]: z.infer<typeof seatClaimedSchema>;
  [NotificationKind.LastUnclaimedSeatClaimed]: z.infer<
    typeof lastUnclaimedSeatClaimedSchema
  >;
  [NotificationKind.CommentReply]: z.infer<typeof commentReplySchema>;
  [NotificationKind.NewQuestion]: z.infer<typeof newQuestionSchema>;
  [NotificationKind.NudgeNotStarted]: z.infer<typeof nudgeNotStartedSchema>;
  [NotificationKind.NudgeStalled]: z.infer<typeof nudgeStalledSchema>;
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

const PURCHASE_KIND_LABELS: Record<
  z.infer<typeof purchaseKindSchema>,
  string
> = {
  individual_purchase: "Individual Purchase",
  team_licence: "Team Licence",
};

const RENDERERS: Partial<Record<NotificationKind, Renderer>> &
  Record<CreatableKind, Renderer> = {
  [NotificationKind.NewOpenRefundRequest]: (raw) => {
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
    const purchaseKind = PURCHASE_KIND_LABELS[data.purchaseKind];
    return {
      text: [
        { text: data.buyerName, bold: true },
        { text: ` asked for a ${formatPrice(data.amountPaid)} refund for ` },
        { text: data.courseTitle, bold: true },
        { text: ` (${purchaseKind})` },
      ],
      emailSentence: `${data.buyerName} asked for a ${formatPrice(data.amountPaid)} refund for "${data.courseTitle}" (${purchaseKind}).`,
      actionLabel: "Decide",
      link,
    };
  },

  [NotificationKind.RefundRequestApproved]: (raw) => {
    const parsed = refundRequestApprovedSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "Your refund request was approved" }],
        actionLabel: "View",
        link: "/settings",
      };
    }
    const data = parsed.data;
    // The spec's words: a Team Licence adds "…and its N Unclaimed Seats can
    // no longer be claimed." to the end of the Individual Purchase line.
    const line = `We'll send your ${formatPrice(data.amountRefunded)} back to the way you paid. It can take a few days to show in your account. You no longer have access to the course`;

    if (data.purchaseKind === "team_licence") {
      const seats =
        data.unclaimedSeatCount === 1
          ? "its 1 Unclaimed Seat can"
          : `its ${data.unclaimedSeatCount} Unclaimed Seats can`;
      return {
        ...refundDecisionRow(data, "approved"),
        emailExtraLine: `${line}, and ${seats} no longer be claimed.`,
      };
    }

    return {
      ...refundDecisionRow(data, "approved"),
      emailExtraLine: `${line}.`,
    };
  },

  [NotificationKind.RefundRequestDeclined]: (raw) => {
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

  [NotificationKind.FirstLessonVideo]: renderFirstLessonVideo,
  [NotificationKind.FirstCourseRating]: renderFirstCourseRating,

  [NotificationKind.CourseArchived]: (raw) => {
    const parsed = courseArchivedSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "A course you're enrolled on has been archived" }],
        actionLabel: "Open course",
        link: "/courses",
      };
    }
    const data = parsed.data;
    return {
      text: [
        { text: data.courseTitle, bold: true },
        { text: " has been archived" },
      ],
      emailSentence: `"${data.courseTitle}" has been archived.`,
      emailExtraLine:
        "It's no longer listed on Cadence, but you're still enrolled and can still watch it.",
      actionLabel: "Open course",
      link: `/courses/${data.courseSlug}`,
    };
  },

  [NotificationKind.CourseArchivedByPlatformAdmin]: (raw) => {
    const parsed = courseArchivedByPlatformAdminSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "Cadence archived one of your courses" }],
        actionLabel: "Open course editor",
        link: "/instructor",
      };
    }
    const data = parsed.data;
    return {
      text: [
        { text: data.platformAdminName, bold: true },
        { text: " archived your course " },
        { text: data.courseTitle, bold: true },
      ],
      emailSentence: `${data.platformAdminName} (Cadence) archived your course "${data.courseTitle}".`,
      emailExtraLine:
        "It's no longer listed; enrolled Students can still watch it.",
      actionLabel: "Open course editor",
      link: `/instructor/${data.courseId}`,
    };
  },

  [NotificationKind.SeatClaimed]: (raw) => {
    const link = "/team";
    const actionLabel = "View team";
    const parsed = seatClaimedSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "A Student claimed a Seat on your Team Licence" }],
        actionLabel,
        link,
      };
    }
    const data = parsed.data;
    const count = `(${data.claimedSeats} of ${data.totalSeats})`;
    return {
      text: [
        { text: data.studentName, bold: true },
        { text: " claimed a Seat on " },
        { text: data.courseTitle, bold: true },
        { text: ` ${count}` },
      ],
      emailSentence: `${data.studentName} claimed a Seat on "${data.courseTitle}" ${count}.`,
      actionLabel,
      link,
    };
  },

  [NotificationKind.LastUnclaimedSeatClaimed]: (raw) => {
    const actionLabel = "Buy more Seats";
    const parsed = lastUnclaimedSeatClaimedSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "The last Seat on your Team Licence was claimed" }],
        actionLabel,
        link: "/team",
      };
    }
    const data = parsed.data;
    const count = `(${data.totalSeats} of ${data.totalSeats})`;
    return {
      text: [
        { text: "The last Seat on " },
        { text: data.courseTitle, bold: true },
        { text: ` was claimed ${count}` },
      ],
      emailSentence: `The last Seat on "${data.courseTitle}" was claimed ${count}.`,
      emailExtraLine: `All ${data.totalSeats} Seats are now claimed.`,
      actionLabel,
      link: `/courses/${data.courseSlug}/purchase?mode=team`,
    };
  },

  [NotificationKind.CommentReply]: renderCommentReply,
  [NotificationKind.NewQuestion]: renderNewQuestion,

  [NotificationKind.NudgeNotStarted]: (raw) => {
    const actionLabel = "Start";
    const parsed = nudgeNotStartedSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "You haven't started one of your courses yet" }],
        actionLabel,
        link: "/dashboard",
      };
    }
    const data = parsed.data;
    return {
      text: [
        { text: "You haven't started " },
        { text: data.courseTitle, bold: true },
        { text: " yet" },
      ],
      emailSentence: `You haven't started "${data.courseTitle}" yet.`,
      actionLabel,
      link: `/courses/${data.courseSlug}/lessons/${data.lessonId}`,
    };
  },

  [NotificationKind.NudgeStalled]: (raw) => {
    const actionLabel = "Resume";
    const parsed = nudgeStalledSchema.safeParse(raw);
    if (!parsed.success) {
      return {
        text: [{ text: "You haven't watched one of your courses for a week" }],
        actionLabel,
        link: "/dashboard",
      };
    }
    const data = parsed.data;
    return {
      text: [
        { text: "You haven't watched " },
        { text: data.courseTitle, bold: true },
        { text: " for a week" },
      ],
      emailSentence: `You haven't watched "${data.courseTitle}" for a week.`,
      emailExtraLine: `You're ${data.percentComplete}% of the way through.`,
      actionLabel,
      link: `/courses/${data.courseSlug}/lessons/${data.lessonId}`,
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

function renderCommentReply(raw: unknown): RenderedNotification {
  const parsed = commentReplySchema.safeParse(raw);
  if (!parsed.success) {
    return {
      text: [{ text: "Someone replied to your comment" }],
      actionLabel: "View reply",
      link: "/",
    };
  }
  const data = parsed.data;
  return {
    text: [
      { text: data.replierName, bold: true },
      { text: " replied to your comment on " },
      { text: data.lessonTitle, bold: true },
    ],
    emailSentence: `${data.replierName} replied to your comment on "${data.lessonTitle}".`,
    actionLabel: "View reply",
    link: `/courses/${data.courseSlug}/lessons/${data.lessonId}#${commentAnchor(data.replyId)}`,
  };
}

function renderNewQuestion(raw: unknown): RenderedNotification {
  const link = "/instructor/questions";
  const parsed = newQuestionSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      text: [{ text: "Someone asked a question" }],
      actionLabel: "Answer",
      link,
    };
  }
  const data = parsed.data;
  return {
    text: [
      { text: data.askerName, bold: true },
      { text: " asked a question on " },
      { text: data.lessonTitle, bold: true },
    ],
    emailSentence: `${data.askerName} asked a question on "${data.lessonTitle}".`,
    actionLabel: "Answer",
    link,
  };
}

function renderFirstCourseRating(raw: unknown): RenderedNotification {
  const link = "/instructor/analytics";
  const parsed = firstCourseRatingSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      text: [{ text: "Your course got its first rating" }],
      actionLabel: "View",
      link,
    };
  }
  const data = parsed.data;
  const filled = Math.min(Math.max(data.rating, 0), MAX_RATING);
  const stars = "★".repeat(filled) + "☆".repeat(MAX_RATING - filled);
  return {
    text: [
      { text: data.courseTitle, bold: true },
      { text: ` got its first rating: ${stars}` },
    ],
    emailSentence: `"${data.courseTitle}" got its first rating: ${filled} out of ${MAX_RATING}.`,
    actionLabel: "View",
    link,
  };
}

function renderFirstLessonVideo(raw: unknown): RenderedNotification {
  const parsed = firstLessonVideoSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      text: [{ text: "A lesson in your course now has a video" }],
      actionLabel: "Watch",
      link: "/dashboard",
    };
  }
  const data = parsed.data;
  return {
    text: [
      { text: data.lessonTitle, bold: true },
      { text: " in " },
      { text: data.courseTitle, bold: true },
      { text: " now has a video" },
    ],
    emailSentence: `The lesson "${data.lessonTitle}" in "${data.courseTitle}" now has a video.`,
    actionLabel: "Watch",
    link: `/courses/${data.courseSlug}/lessons/${data.lessonId}`,
  };
}

export function renderNotification(
  kind: NotificationKind,
  data: unknown
): RenderedNotification {
  const render = RENDERERS[kind];
  if (render) return render(data);
  // Only reachable for a kind stored by a newer version of Cadence.
  return {
    text: [{ text: "You have a new Notification" }],
    actionLabel: "Open",
    link: "/",
  };
}
