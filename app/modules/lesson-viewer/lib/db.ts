import type { BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import type * as schema from "~/db/schema";

export type Db = BetterSQLite3Database<typeof schema>;

/** A Student's place in a lesson: whose progress, on which lesson. */
export type StudentLesson = { userId: number; lessonId: number };
