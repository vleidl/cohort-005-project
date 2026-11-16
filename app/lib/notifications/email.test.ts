import { describe, it, expect } from "vitest";
import { NotificationKind } from "~/db/schema";
import { renderEmailCopy } from "./email";

const SITE = "https://cadence.dev";
const RECIPIENT = 3;
const SECRET = "test-off-link-secret";

function bodyLines(kind: NotificationKind, data: unknown) {
  return renderEmailCopy(kind, data, 7, RECIPIENT, SITE, SECRET).body.split("\n");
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
