import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { migrate } from "drizzle-orm/better-sqlite3/migrator";
import { existsSync } from "fs";
import path from "path";
import { fileURLToPath } from "url";

import * as schema from "../app/db/schema";
import { syncAllUsers } from "../app/lib/notification-preferences.server";
import { defaultNotifications } from "../app/lib/notifications.server";
import { seedComments } from "./seed/comments";
import { seedCategories } from "./seed/course-content";
import { seedCourse1, seedCourse2 } from "./seed/courses-1-2";
import { seedCourse3, seedCourse4, seedCourse5 } from "./seed/courses-3-5";
import {
  seedEnrollmentsAndRatings,
  seedLessonProgress,
} from "./seed/enrollments";
import { seedGeneratedHistory } from "./seed/generated-history";
import {
  seedFurtherTeamPurchases,
  seedPurchasesAndFirstTeam,
} from "./seed/purchases";
import { seedQuizAttempts, seedQuizzes } from "./seed/quizzes";
import { seedRefundRequests } from "./seed/refunds";
import { printSummary } from "./seed/summary";
import { seedUsers } from "./seed/users";
import { flushWatchEvents, seedWatchEvents } from "./seed/watch-events";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const migrationsFolder = path.resolve(__dirname, "../drizzle");

// Runs under tsx, not Vite, so load .env for the Knock keys ourselves.
const envFile = path.resolve(__dirname, "../.env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const sqlite = new Database("data.db");

sqlite.pragma("journal_mode = WAL");
sqlite.pragma("foreign_keys = ON");

const db = drizzle(sqlite, { schema });

// ─── Seed Data ───
// Each phase lives in scripts/seed/ and runs in the order below; later phases
// take what earlier ones returned.

async function seed() {
  console.log("Seeding database...");

  // Drop and recreate tables for a clean seed
  sqlite.exec(`
    DROP TABLE IF EXISTS bookmarks;
    DROP TABLE IF EXISTS notes;
    DROP TABLE IF EXISTS comments;
    DROP TABLE IF EXISTS course_ratings;
    DROP TABLE IF EXISTS video_watch_events;
    DROP TABLE IF EXISTS quiz_answers;
    DROP TABLE IF EXISTS quiz_attempts;
    DROP TABLE IF EXISTS quiz_options;
    DROP TABLE IF EXISTS quiz_questions;
    DROP TABLE IF EXISTS quizzes;
    DROP TABLE IF EXISTS lesson_progress;
    DROP TABLE IF EXISTS coupons;
    DROP TABLE IF EXISTS team_members;
    DROP TABLE IF EXISTS teams;
    DROP TABLE IF EXISTS refunds;
    DROP TABLE IF EXISTS purchases;
    DROP TABLE IF EXISTS enrollments;
    DROP TABLE IF EXISTS lessons;
    DROP TABLE IF EXISTS modules;
    DROP TABLE IF EXISTS courses;
    DROP TABLE IF EXISTS categories;
    DROP TABLE IF EXISTS users;
    DROP TABLE IF EXISTS __drizzle_migrations;
  `);

  // Create tables using the same Drizzle migrations as the live database
  migrate(db, { migrationsFolder });

  console.log("Tables created.");

  const {
    admin,
    instructor1,
    instructor2,
    students,
    bossy,
    cohort,
    studentByEmail,
  } = seedUsers(db);

  const catBySlug = seedCategories(db);

  const { course1, course1LessonIds } = seedCourse1(db, {
    instructor1,
    catBySlug,
  });
  const { course2, course2LessonIds } = seedCourse2(db, {
    instructor2,
    catBySlug,
  });
  const { course3, course3LessonIds } = seedCourse3(db, {
    instructor1,
    catBySlug,
  });
  seedCourse4(db, { instructor2, catBySlug });
  seedCourse5(db, { instructor2, catBySlug });

  const quizzes = seedQuizzes(db, { course1LessonIds, course2LessonIds });

  seedEnrollmentsAndRatings(db, { students, course1, course2 });

  seedComments(db, {
    admin,
    instructor1,
    instructor2,
    students,
    course1LessonIds,
    course2LessonIds,
  });

  seedLessonProgress(db, { students, course1LessonIds, course2LessonIds });

  seedQuizAttempts(db, { students, ...quizzes });

  const { watchEventRows, addWatchSession } = seedWatchEvents({
    students,
    course1LessonIds,
    course2LessonIds,
  });

  seedPurchasesAndFirstTeam(db, {
    students,
    bossy,
    course1,
    course2,
    studentByEmail,
  });

  seedGeneratedHistory(db, {
    cohort,
    course1,
    course1LessonIds,
    course2,
    course2LessonIds,
    course3,
    course3LessonIds,
    addWatchSession,
  });

  const { novakLicence } = seedFurtherTeamPurchases(db, {
    course1,
    course3,
    studentByEmail,
  });

  seedRefundRequests(db, {
    course1,
    course1LessonIds,
    studentByEmail,
    novakLicence,
  });

  flushWatchEvents(db, watchEventRows);

  printSummary(db);

  // ─── Sync users to Knock ───
  // Name, email, avatar, and default preferences for anyone without a set.
  if (process.env.KNOCK_SECRET_API_KEY) {
    const synced = await syncAllUsers(db, await defaultNotifications());
    console.log(`  Synced ${synced} users to Knock.`);
  } else {
    console.log("  Skipped Knock user sync: KNOCK_SECRET_API_KEY is not set.");
  }
}

seed().catch(console.error);
