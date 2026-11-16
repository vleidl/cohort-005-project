import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import * as schema from "~/db/schema";
import { NotificationKind, TeamMemberRole, UserRole } from "~/db/schema";
import {
  isTopicOn,
  listEmailSwitches,
  setEmailSwitch,
  setTopic,
} from "./preferences.server";

type TestDb = ReturnType<typeof createTestDb>;

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

function addUser(name: string, email: string, role: UserRole) {
  return db
    .insert(schema.users)
    .values({ name, email, role })
    .returning()
    .get();
}

function makeTeamAdmin(userId: number) {
  const team = db.insert(schema.teams).values({}).returning().get();
  db.insert(schema.teamMembers)
    .values({ teamId: team.id, userId, role: TeamMemberRole.Admin })
    .run();
}

function switchesOf(userId: number) {
  return listEmailSwitches(db, userId).map((s) => [s.label, s.on, s.locked]);
}

describe("the email switches a person sees", () => {
  it("shows a Student their kinds, Important on, informational off, refund decisions locked on, and Nudges on", () => {
    expect(switchesOf(base.user.id)).toEqual([
      ["replies to my comments", true, false],
      ["new videos in my courses", false, false],
      ["archived courses", true, false],
      ["approved refund requests", true, true],
      ["declined refund requests", true, true],
      ["nudges", true, false],
    ]);
  });

  it("shows an Instructor the kinds about their courses", () => {
    expect(switchesOf(base.instructor.id)).toEqual([
      ["replies to my comments", true, false],
      ["new questions on my lessons", true, false],
      ["first ratings on my courses", false, false],
      ["my courses being archived by Cadence", true, false],
    ]);
  });

  it("shows a Platform Admin new refund requests", () => {
    const platformAdmin = addUser("Pat", "pat@example.com", UserRole.Admin);

    expect(switchesOf(platformAdmin.id)).toEqual([
      ["replies to my comments", true, false],
      ["new refund requests", true, false],
    ]);
  });

  it("shows a Student who is also a Team Admin both sets", () => {
    makeTeamAdmin(base.user.id);

    expect(switchesOf(base.user.id)).toEqual([
      ["replies to my comments", true, false],
      ["new videos in my courses", false, false],
      ["archived courses", true, false],
      ["approved refund requests", true, true],
      ["declined refund requests", true, true],
      ["seats being claimed", false, false],
      ["running out of seats", true, false],
      ["nudges", true, false],
    ]);
  });

  it("shows an Instructor who is a Team Admin the Team Licence kinds, refund decisions included", () => {
    makeTeamAdmin(base.instructor.id);

    expect(switchesOf(base.instructor.id).map(([label]) => label)).toEqual([
      "replies to my comments",
      "approved refund requests",
      "declined refund requests",
      "new questions on my lessons",
      "first ratings on my courses",
      "my courses being archived by Cadence",
      "seats being claimed",
      "running out of seats",
    ]);
  });
});

describe("setting a switch", () => {
  it("switches an Important kind off, and back on", () => {
    setTopic(db, base.user.id, NotificationKind.CommentReply, false);
    expect(isTopicOn(db, base.user.id, NotificationKind.CommentReply)).toBe(
      false
    );
    expect(switchesOf(base.user.id)[0]).toEqual([
      "replies to my comments",
      false,
      false,
    ]);

    setTopic(db, base.user.id, NotificationKind.CommentReply, true);
    expect(isTopicOn(db, base.user.id, NotificationKind.CommentReply)).toBe(
      true
    );
  });

  it("switches an informational kind on", () => {
    setTopic(db, base.user.id, NotificationKind.FirstLessonVideo, true);

    expect(isTopicOn(db, base.user.id, NotificationKind.FirstLessonVideo)).toBe(
      true
    );
  });

  it("changes nothing when a switch is set to what it already is", () => {
    setTopic(db, base.user.id, NotificationKind.CommentReply, false);
    setTopic(db, base.user.id, NotificationKind.CommentReply, false);

    expect(isTopicOn(db, base.user.id, NotificationKind.CommentReply)).toBe(
      false
    );
  });

  it("only affects the person who set it", () => {
    setTopic(db, base.user.id, NotificationKind.CommentReply, false);

    expect(
      isTopicOn(db, base.instructor.id, NotificationKind.CommentReply)
    ).toBe(true);
  });

  it("starts the Nudges topic on", () => {
    expect(isTopicOn(db, base.user.id, "nudges")).toBe(true);

    setTopic(db, base.user.id, "nudges", false);
    expect(isTopicOn(db, base.user.id, "nudges")).toBe(false);
  });

  it("lets a person flip only the switches shown to them on Settings", () => {
    expect(
      setEmailSwitch(db, base.user.id, NotificationKind.CourseArchived, false)
    ).toBe(true);
    expect(isTopicOn(db, base.user.id, NotificationKind.CourseArchived)).toBe(
      false
    );

    expect(
      setEmailSwitch(db, base.user.id, NotificationKind.NewQuestion, false)
    ).toBe(false);
    expect(
      setEmailSwitch(
        db,
        base.user.id,
        NotificationKind.RefundRequestDeclined,
        false
      )
    ).toBe(false);
    expect(isTopicOn(db, base.user.id, NotificationKind.NewQuestion)).toBe(true);
  });

  it("lets a Student switch Nudges off from Settings, in both Channels", () => {
    expect(setEmailSwitch(db, base.user.id, "nudges", false)).toBe(true);

    expect(isTopicOn(db, base.user.id, "nudges")).toBe(false);
    expect(listEmailSwitches(db, base.user.id).at(-1)).toEqual({
      topic: "nudges",
      label: "nudges",
      on: false,
      locked: false,
      bothChannels: true,
    });
  });

  it("shows no Nudges switch to anyone but a Student", () => {
    expect(setEmailSwitch(db, base.instructor.id, "nudges", false)).toBe(false);
    expect(isTopicOn(db, base.instructor.id, "nudges")).toBe(true);
  });

  it("refuses to switch off an always-emailed kind", () => {
    expect(() =>
      setTopic(db, base.user.id, NotificationKind.RefundRequestApproved, false)
    ).toThrow();
    expect(
      isTopicOn(db, base.user.id, NotificationKind.RefundRequestApproved)
    ).toBe(true);
  });
});
