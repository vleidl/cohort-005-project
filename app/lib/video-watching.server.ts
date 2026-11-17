import { videoWatchEvents } from "~/db/schema";
import type { Db } from "~/db/types";
import { markNudgesReadOnWatching } from "~/lib/notifications/nudges.server";

// ─── Video watching ───
// Recording what a Student watches. Every function takes the database first,
// so tests can hand in an in-memory one, and `now` last.

export type WatchEvent = {
  userId: number;
  lessonId: number;
  eventType: string;
  positionSeconds: number;
};

/**
 * Records one event from a lesson's video player. An event past the start of
 * the video is Watched time, which also marks the Student's unread Nudges
 * about that course read.
 */
export function recordWatchEvent(
  db: Db,
  event: WatchEvent,
  now: Date
): void {
  const { userId, lessonId, eventType, positionSeconds } = event;
  db.transaction((tx) => {
    tx.insert(videoWatchEvents)
      .values({
        userId,
        lessonId,
        eventType,
        positionSeconds,
        createdAt: now.toISOString(),
      })
      .run();
    if (positionSeconds > 0) {
      markNudgesReadOnWatching(tx, userId, lessonId, now);
    }
  });
}
