import { describe, it, expect } from "vitest";
import { NotificationKind } from "~/db/schema";
import { renderEmailCopy } from "./email";

const SITE = "https://cadence.dev";
const RECIPIENT = 3;
const SECRET = "test-off-link-secret";

function bodyLines(kind: NotificationKind, data: unknown) {
  return renderEmailCopy(kind, data, 7, RECIPIENT, SITE, SECRET).body.split(
    "\n"
  );
}

describe("the email copy of a Notification", () => {
  it("tells an enrolled Student an archived course can still be watched", () => {
    const { subject, body } = renderEmailCopy(
      NotificationKind.CourseArchived,
      { courseTitle: "Node.js Fundamentals", courseSlug: "node" },
      7,
      RECIPIENT,
      SITE,
      SECRET
    );

    expect(subject).toBe("Node.js Fundamentals has been archived");
    expect(body.split("\n").slice(0, 4)).toEqual([
      '"Node.js Fundamentals" has been archived.',
      "It's no longer listed on Cadence, but you're still enrolled and can still watch it.",
      "",
      "Open course: https://cadence.dev/notifications/7/open",
    ]);
  });

  it("names the Platform Admin as Cadence's when they archive an Instructor's course", () => {
    expect(
      bodyLines(NotificationKind.CourseArchivedByPlatformAdmin, {
        platformAdminName: "Jordan Blake",
        courseTitle: "Node.js Fundamentals",
        courseId: 3,
      }).slice(0, 2)
    ).toEqual([
      'Jordan Blake (Cadence) archived your course "Node.js Fundamentals".',
      "It's no longer listed; enrolled Students can still watch it.",
    ]);
  });

  it("says every Seat is claimed when the last one goes", () => {
    expect(
      bodyLines(NotificationKind.LastUnclaimedSeatClaimed, {
        courseTitle: "Advanced React Patterns",
        courseSlug: "arp",
        totalSeats: 5,
      }).slice(0, 2)
    ).toEqual([
      'The last Seat on "Advanced React Patterns" was claimed (5 of 5).',
      "All 5 Seats are now claimed.",
    ]);
  });

  it("ends a switchable kind with its one-click off-link and the Settings link", () => {
    const lines = bodyLines(NotificationKind.NewQuestion, {
      askerName: "Sam Lee",
      lessonTitle: "Conditional types",
    });

    expect(lines[0]).toBe('Sam Lee asked a question on "Conditional types".');
    const [rule, stop, settings] = lines.slice(-3);
    expect(rule).toBe("—");
    expect(stop).toMatch(
      /^Stop emailing me about new questions on my lessons: https:\/\/cadence\.dev\/email-off\?user=3&topic=new_question&sig=[0-9a-f]{64}$/
    );
    expect(settings).toBe(
      "Notification settings: https://cadence.dev/settings#notifications"
    );
  });

  it("gives a switchable kind the one-click unsubscribe headers, pointing at its off-link", () => {
    const { body, headers } = renderEmailCopy(
      NotificationKind.CommentReply,
      {
        replierName: "Sam Lee",
        lessonTitle: "Grid areas",
        courseSlug: "css",
        lessonId: 4,
        replyId: 9,
      },
      7,
      RECIPIENT,
      SITE,
      SECRET
    );
    const offLink = body.match(/https:\/\/cadence\.dev\/email-off\?\S+/)?.[0];

    expect(offLink).toBeDefined();
    expect(headers).toEqual({
      "List-Unsubscribe": `<${offLink}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    });
  });

  it("gives a refund decision the always-emailed line, and no off-link or unsubscribe header", () => {
    const { body, headers } = renderEmailCopy(
      NotificationKind.RefundRequestDeclined,
      {
        purchaseKind: "individual_purchase",
        courseTitle: "CSS Grid Mastery",
        courseSlug: "css",
        decisionNote: null,
      },
      7,
      RECIPIENT,
      SITE,
      SECRET
    );

    expect(body.split("\n").slice(-3)).toEqual([
      "—",
      "We always email you about refunds, because they change what you paid for or can access.",
      "Notification settings: https://cadence.dev/settings#notifications",
    ]);
    expect(body).not.toContain("email-off");
    expect(headers).toEqual({});
  });

  it("tells a Stalled Student how far through they are, and offers to stop Nudges in the app too", () => {
    const lines = bodyLines(NotificationKind.NudgeStalled, {
      courseTitle: "CSS Grid Mastery",
      courseSlug: "css",
      lessonId: 4,
      percentComplete: 40,
    });

    expect(lines.slice(0, 4)).toEqual([
      'You haven\'t watched "CSS Grid Mastery" for a week.',
      "You're 40% of the way through.",
      "",
      "Resume: https://cadence.dev/notifications/7/open",
    ]);
    const [rule, stop, settings] = lines.slice(-3);
    expect(rule).toBe("—");
    expect(stop).toMatch(
      /^Stop sending me these nudges \(in the app too\): https:\/\/cadence\.dev\/email-off\?user=3&topic=nudges&sig=[0-9a-f]{64}$/
    );
    expect(settings).toBe(
      "Notification settings: https://cadence.dev/settings#notifications"
    );
  });

  it("still renders a Notification whose data is from an older shape", () => {
    const { subject, body } = renderEmailCopy(
      NotificationKind.RefundRequestApproved,
      { courseTitle: "Old" },
      7,
      RECIPIENT,
      SITE,
      SECRET
    );

    expect(subject).toBe("Your refund request was approved");
    expect(body).toContain("View: https://cadence.dev/notifications/7/open");
  });
});

const OPEN_LINK = "https://cadence.dev/notifications/7/open";
const SETTINGS_LINE =
  "Notification settings: https://cadence.dev/settings#notifications";

/** The whole email copy, with the off-link's signature masked. */
function emailOf(kind: NotificationKind, data: unknown) {
  const { subject, body } = renderEmailCopy(
    kind,
    data,
    7,
    RECIPIENT,
    SITE,
    SECRET
  );
  return {
    subject,
    lines: body.replace(/sig=[0-9a-f]{64}/, "sig=SIG").split("\n"),
  };
}

function offLine(words: string, topic: string) {
  return `${words}: https://cadence.dev/email-off?user=3&topic=${topic}&sig=SIG`;
}

describe("the email copy of each kind", () => {
  it("Reply to your Comment", () => {
    expect(
      emailOf(NotificationKind.CommentReply, {
        replierName: "Sam Lee",
        lessonTitle: "Grid areas",
        courseSlug: "css",
        lessonId: 4,
        replyId: 9,
      })
    ).toEqual({
      subject: "Sam Lee replied to your comment on Grid areas",
      lines: [
        'Sam Lee replied to your comment on "Grid areas".',
        "",
        `View reply: ${OPEN_LINK}`,
        "",
        "—",
        offLine(
          "Stop emailing me about replies to my comments",
          "comment_reply"
        ),
        SETTINGS_LINE,
      ],
    });
  });

  it("New Question", () => {
    expect(
      emailOf(NotificationKind.NewQuestion, {
        askerName: "Sam Lee",
        lessonTitle: "Conditional types",
      })
    ).toEqual({
      subject: "Sam Lee asked a question on Conditional types",
      lines: [
        'Sam Lee asked a question on "Conditional types".',
        "",
        `Answer: ${OPEN_LINK}`,
        "",
        "—",
        offLine(
          "Stop emailing me about new questions on my lessons",
          "new_question"
        ),
        SETTINGS_LINE,
      ],
    });
  });

  it("First video on a lesson", () => {
    expect(
      emailOf(NotificationKind.FirstLessonVideo, {
        lessonId: 4,
        lessonTitle: "Grid areas",
        courseSlug: "css",
        courseTitle: "CSS Grid Mastery",
      })
    ).toEqual({
      subject: "Grid areas in CSS Grid Mastery now has a video",
      lines: [
        'The lesson "Grid areas" in "CSS Grid Mastery" now has a video.',
        "",
        `Watch: ${OPEN_LINK}`,
        "",
        "—",
        offLine(
          "Stop emailing me about new videos in my courses",
          "first_lesson_video"
        ),
        SETTINGS_LINE,
      ],
    });
  });

  it("First rating", () => {
    expect(
      emailOf(NotificationKind.FirstCourseRating, {
        courseTitle: "CSS Grid Mastery",
        rating: 4,
      })
    ).toEqual({
      subject: "CSS Grid Mastery got its first rating: ★★★★☆",
      lines: [
        '"CSS Grid Mastery" got its first rating: 4 out of 5.',
        "",
        `View: ${OPEN_LINK}`,
        "",
        "—",
        offLine(
          "Stop emailing me about first ratings on my courses",
          "first_course_rating"
        ),
        SETTINGS_LINE,
      ],
    });
  });

  it("New Open Refund Request", () => {
    expect(
      emailOf(NotificationKind.NewOpenRefundRequest, {
        buyerName: "Priya Shah",
        amountPaid: 15800,
        courseTitle: "CSS Grid Mastery",
        purchaseKind: "team_licence",
      })
    ).toEqual({
      subject:
        "Priya Shah asked for a $158.00 refund for CSS Grid Mastery (Team Licence)",
      lines: [
        'Priya Shah asked for a $158.00 refund for "CSS Grid Mastery" (Team Licence).',
        "",
        `Decide: ${OPEN_LINK}`,
        "",
        "—",
        offLine(
          "Stop emailing me about new refund requests",
          "new_open_refund_request"
        ),
        SETTINGS_LINE,
      ],
    });
  });

  it("Seat claimed", () => {
    expect(
      emailOf(NotificationKind.SeatClaimed, {
        studentName: "Sam Lee",
        courseTitle: "CSS Grid Mastery",
        claimedSeats: 2,
        totalSeats: 5,
      })
    ).toEqual({
      subject: "Sam Lee claimed a Seat on CSS Grid Mastery (2 of 5)",
      lines: [
        'Sam Lee claimed a Seat on "CSS Grid Mastery" (2 of 5).',
        "",
        `View team: ${OPEN_LINK}`,
        "",
        "—",
        offLine("Stop emailing me about seats being claimed", "seat_claimed"),
        SETTINGS_LINE,
      ],
    });
  });

  it("Not started", () => {
    expect(
      emailOf(NotificationKind.NudgeNotStarted, {
        courseTitle: "CSS Grid Mastery",
        courseSlug: "css",
        lessonId: 4,
      })
    ).toEqual({
      subject: "You haven't started CSS Grid Mastery yet",
      lines: [
        'You haven\'t started "CSS Grid Mastery" yet.',
        "",
        `Start: ${OPEN_LINK}`,
        "",
        "—",
        offLine("Stop sending me these nudges (in the app too)", "nudges"),
        SETTINGS_LINE,
      ],
    });
  });

  it.each([
    [
      NotificationKind.CommentReply,
      "Someone replied to your comment",
      "View reply",
    ],
    [NotificationKind.NewQuestion, "Someone asked a question", "Answer"],
    [
      NotificationKind.FirstLessonVideo,
      "A lesson in your course now has a video",
      "Watch",
    ],
    [
      NotificationKind.FirstCourseRating,
      "Your course got its first rating",
      "View",
    ],
    [
      NotificationKind.NewOpenRefundRequest,
      "Someone asked for a refund",
      "Decide",
    ],
    [
      NotificationKind.SeatClaimed,
      "A Student claimed a Seat on your Team Licence",
      "View team",
    ],
    [
      NotificationKind.NudgeNotStarted,
      "You haven't started one of your courses yet",
      "Start",
    ],
  ])("still renders %s from an older data shape", (kind, subject, action) => {
    const { subject: rendered, lines } = emailOf(kind, { legacy: true });

    expect(rendered).toBe(subject);
    expect(lines.slice(0, 3)).toEqual([
      `${subject}.`,
      "",
      `${action}: ${OPEN_LINK}`,
    ]);
    expect(lines.at(-1)).toBe(SETTINGS_LINE);
  });
});
