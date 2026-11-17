import { describe, it, expect, beforeEach } from "vitest";
import { createTestDb, seedBaseData } from "~/test/setup";
import { NotificationKind } from "~/db/schema";
import { followOffLink, offLinkUrl } from "./off-links.server";
import { isTopicOn } from "./preferences.server";

type TestDb = ReturnType<typeof createTestDb>;

const SITE = "https://cadence.dev";
const SECRET = "test-off-link-secret";

let db: TestDb;
let base: ReturnType<typeof seedBaseData>;

beforeEach(() => {
  db = createTestDb();
  base = seedBaseData(db);
});

function linkFor(userId: number, topic: Parameters<typeof offLinkUrl>[1]) {
  const url = offLinkUrl(userId, topic, SITE, SECRET);
  if (!url) throw new Error("Expected an off-link");
  return new URL(url);
}

describe("one-click off-links", () => {
  it("switches the topic off without a session and names what was switched off", () => {
    const url = linkFor(base.user.id, NotificationKind.CommentReply);

    expect(url.origin).toBe(SITE);
    expect(followOffLink(db, url.searchParams, SECRET)).toEqual({
      ok: true,
      label: "replies to my comments",
      bothChannels: false,
    });
    expect(isTopicOn(db, base.user.id, NotificationKind.CommentReply)).toBe(
      false
    );
  });

  it("changes nothing more when followed twice", () => {
    const url = linkFor(base.user.id, NotificationKind.CommentReply);

    followOffLink(db, url.searchParams, SECRET);
    expect(followOffLink(db, url.searchParams, SECRET)).toMatchObject({
      ok: true,
    });
    expect(isTopicOn(db, base.user.id, NotificationKind.CommentReply)).toBe(
      false
    );
  });

  it("switches off an informational kind someone switched on", () => {
    const url = linkFor(base.user.id, NotificationKind.FirstLessonVideo);

    followOffLink(db, url.searchParams, SECRET);

    expect(isTopicOn(db, base.user.id, NotificationKind.FirstLessonVideo)).toBe(
      false
    );
  });

  it("works for the Nudges topic, which stops them in the app too", () => {
    expect(
      followOffLink(db, linkFor(base.user.id, "nudges").searchParams, SECRET)
    ).toEqual({ ok: true, label: "nudges", bothChannels: true });

    expect(isTopicOn(db, base.user.id, "nudges")).toBe(false);
  });

  it("rejects a link whose person was changed", () => {
    const params = linkFor(base.user.id, NotificationKind.CommentReply)
      .searchParams;
    params.set("user", String(base.instructor.id));

    expect(followOffLink(db, params, SECRET)).toEqual({ ok: false });
    expect(
      isTopicOn(db, base.instructor.id, NotificationKind.CommentReply)
    ).toBe(true);
  });

  it("rejects a link whose topic was changed", () => {
    const params = linkFor(base.user.id, NotificationKind.CommentReply)
      .searchParams;
    params.set("topic", NotificationKind.CourseArchived);

    expect(followOffLink(db, params, SECRET)).toEqual({ ok: false });
    expect(isTopicOn(db, base.user.id, NotificationKind.CourseArchived)).toBe(
      true
    );
  });

  it("rejects a link with a forged signature, or none", () => {
    const params = linkFor(base.user.id, NotificationKind.CommentReply)
      .searchParams;

    params.set("sig", "0".repeat(64));
    expect(followOffLink(db, params, SECRET)).toEqual({ ok: false });
    params.delete("sig");
    expect(followOffLink(db, params, SECRET)).toEqual({ ok: false });
  });

  it("rejects a link signed with another secret", () => {
    const url = new URL(
      offLinkUrl(base.user.id, NotificationKind.CommentReply, SITE, "other") ??
        ""
    );

    expect(followOffLink(db, url.searchParams, SECRET)).toEqual({ ok: false });
  });

  it("gives an always-emailed kind no off-link", () => {
    expect(
      offLinkUrl(base.user.id, NotificationKind.RefundRequestApproved, SITE, SECRET)
    ).toBeNull();
  });
});
