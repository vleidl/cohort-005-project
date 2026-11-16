import { describe, it, expect } from "vitest";
import { NotificationKind } from "~/db/schema";
import { renderEmailCopy } from "./email";

const SITE = "https://cadence.dev";

function bodyLines(kind: NotificationKind, data: unknown) {
  return renderEmailCopy(kind, data, 7, SITE).body.split("\n");
}

describe("the email copy of a Notification", () => {
  it("tells an enrolled Student an archived course can still be watched", () => {
    const { subject, body } = renderEmailCopy(
      NotificationKind.CourseArchived,
      { courseTitle: "Node.js Fundamentals", courseSlug: "node" },
      7,
      SITE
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

  it("ends a switchable kind with the Settings link only, and no refund line", () => {
    const lines = bodyLines(NotificationKind.NewQuestion, {
      askerName: "Sam Lee",
      lessonTitle: "Conditional types",
    });

    expect(lines[0]).toBe('Sam Lee asked a question on "Conditional types".');
    expect(lines.slice(-2)).toEqual([
      "—",
      "Notification settings: https://cadence.dev/settings#notifications",
    ]);
  });

  it("still renders a Notification whose data is from an older shape", () => {
    const { subject, body } = renderEmailCopy(
      NotificationKind.RefundRequestApproved,
      { courseTitle: "Old" },
      7,
      SITE
    );

    expect(subject).toBe("Your refund request was approved");
    expect(body).toContain("View: https://cadence.dev/notifications/7/open");
  });
});
