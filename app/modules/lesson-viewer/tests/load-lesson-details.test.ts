import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "~/db/schema";
import { saveNote } from "~/lib/notes.server";
import { toggleBookmark } from "~/lib/bookmarks.server";
import {
  buildLessonWorld,
  enroll,
  studentDecisions,
  type LessonWorld,
} from "./fixtures";

let world: LessonWorld;

beforeEach(() => {
  world = buildLessonWorld();
});

function watched(positions: number[]) {
  for (const positionSeconds of positions) {
    world.db
      .insert(schema.videoWatchEvents)
      .values({
        userId: world.base.user.id,
        lessonId: world.first.id,
        eventType: "progress",
        positionSeconds,
        createdAt: `2026-03-01T10:00:0${positions.indexOf(positionSeconds)}Z`,
      })
      .run();
  }
}

describe("loadLessonPage for an enrolled Student", () => {
  beforeEach(() => enroll(world));

  async function open(lessonId: number) {
    return world.viewer.loadLessonPage(
      studentDecisions(world, lessonId),
      lessonId
    );
  }

  it("resumes the video where the Student left it, with how far they got", async () => {
    // The lesson's video is 10 minutes; they reached 7:30, then went back to 2:00.
    watched([450, 120]);

    const page = await open(world.first.id);

    expect(page).toMatchObject({ lastWatchPosition: 120, watchProgress: 75 });
  });

  it("shows no watch state for a lesson without a video", async () => {
    const page = await open(world.second.id);

    expect(page).toMatchObject({ lastWatchPosition: 0, watchProgress: 0 });
  });

  it("links the last lesson back to the one before it and has no quiz", async () => {
    const page = await open(world.second.id);

    expect(page).toMatchObject({
      prevLesson: { id: world.first.id, title: "Lesson 1" },
      nextLesson: null,
      quiz: null,
      bestAttempt: null,
    });
  });

  it("includes the Student's Bookmark and Note", async () => {
    const now = new Date("2026-03-01T10:00:00.000Z");
    toggleBookmark(world.db, world.base.user.id, world.first.id, now);
    saveNote(world.db, world.base.user.id, world.first.id, "Remember", now);

    const page = await open(world.first.id);

    expect(page).toMatchObject({
      bookmarked: true,
      note: { body: "Remember", updatedAt: "2026-03-01T10:00:00.000Z" },
    });
  });
});

describe("loadLessonPage for someone who cannot take the course", () => {
  it("shows the owning Instructor the content without recording progress", async () => {
    const instructor = world.base.instructor;
    const decisions = world.permissions.decide(
      { id: instructor.id, role: "instructor", country: null },
      { courseId: world.base.course.id, lessonId: world.first.id }
    );
    if (!decisions.found) throw new Error("course not found");

    const page = await world.viewer.loadLessonPage(decisions, world.first.id);

    expect(page).toMatchObject({
      view: "full",
      currentUserId: instructor.id,
      lessonStatus: null,
      lessonProgressMap: {},
      canModerate: true,
    });
  });

  it("locks the lesson for somebody signed out", async () => {
    const decisions = world.permissions.decide(null, {
      courseId: world.base.course.id,
      lessonId: world.first.id,
    });
    if (!decisions.found) throw new Error("course not found");

    const page = await world.viewer.loadLessonPage(decisions, world.first.id);

    expect(page).toMatchObject({
      view: "locked",
      lockedReason: { kind: "signed-out" },
    });
  });
});
