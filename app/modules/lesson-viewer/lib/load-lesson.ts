import type {
  CourseDecisions,
  DenialReason,
} from "~/modules/permissions/course-permissions.server";
import type { lessons } from "~/db/schema";
import { isBookmarked } from "~/lib/bookmarks.server";
import { getNote } from "~/lib/notes.server";
import { renderMarkdown } from "~/lib/markdown.server";
import type { Db, StudentLesson } from "./db";
import {
  flattenCourseLessons,
  getCourseWithDetails,
  getLessonById,
  getModuleById,
  getUserById,
} from "./course";
import {
  calculateWatchProgress,
  getLastWatchPosition,
  getLessonProgress,
  getLessonProgressForCourse,
  markLessonInProgress,
} from "./progress";
import { getLessonThread, renderThread } from "./thread";
import { loadQuiz } from "./lesson-quiz";

type FoundDecisions = Extract<CourseDecisions, { found: true }>;
type Lesson = typeof lessons.$inferSelect;
type CourseWithDetails = NonNullable<ReturnType<typeof getCourseWithDetails>>;

function toCurriculum(course: CourseWithDetails) {
  return course.modules.map((m) => ({
    id: m.id,
    title: m.title,
    lessons: m.lessons.map((l) => ({ id: l.id, title: l.title })),
  }));
}

function watchState(db: Db, key: StudentLesson, lesson: Lesson) {
  if (!lesson.videoUrl) return { lastWatchPosition: 0, watchProgress: 0 };
  const videoDurationSeconds = (lesson.durationMinutes ?? 0) * 60;
  return {
    lastWatchPosition: getLastWatchPosition(db, key),
    watchProgress:
      videoDurationSeconds > 0
        ? calculateWatchProgress(db, key, videoDurationSeconds)
        : 0,
  };
}

/**
 * Marks the lesson in progress and reads the Student's progress. Progress is
 * recorded only for people who can take the course, so a Student under a
 * Country Lock gets none.
 */
function loadProgress(
  db: Db,
  { course, person, take }: FoundDecisions,
  lesson: Lesson
) {
  const lessonProgressMap: Record<number, string> = {};
  if (!person || !take.allowed) {
    return {
      lessonStatus: null,
      lastWatchPosition: 0,
      watchProgress: 0,
      lessonProgressMap,
    };
  }

  const key = { userId: person.id, lessonId: lesson.id };
  markLessonInProgress(db, key);
  const lessonStatus: string | null =
    getLessonProgress(db, key)?.status ?? null;
  for (const record of getLessonProgressForCourse(db, person.id, course.id)) {
    lessonProgressMap[record.lessonId] = record.status;
  }
  return { lessonStatus, ...watchState(db, key, lesson), lessonProgressMap };
}

function neighbours(course: CourseWithDetails, lessonId: number) {
  const allLessons = flattenCourseLessons(course);
  const currentIndex = allLessons.findIndex((l) => l.id === lessonId);
  return {
    prevLesson: currentIndex > 0 ? allLessons[currentIndex - 1] : null,
    nextLesson:
      currentIndex < allLessons.length - 1
        ? allLessons[currentIndex + 1]
        : null,
  };
}

/** Comments, Bookmark and Note: confidential to the course. */
async function loadStudentExtras(
  db: Db,
  userId: number | null,
  lessonId: number
) {
  const comments = await renderThread(getLessonThread(db, lessonId));
  const bookmarked = userId ? isBookmarked(db, userId, lessonId) : false;
  const note = userId ? getNote(db, userId, lessonId) : undefined;
  return {
    comments,
    bookmarked,
    note: note ? { body: note.body, updatedAt: note.updatedAt } : null,
  };
}

async function fullPage(
  db: Db,
  decisions: FoundDecisions,
  found: { course: CourseWithDetails; lesson: Lesson }
) {
  const { course, lesson } = found;
  const currentUserId = decisions.person?.id ?? null;
  const instructor = getUserById(db, decisions.course.instructorId);

  return {
    view: "full" as const,
    lesson,
    contentHtml: lesson.content ? await renderMarkdown(lesson.content) : null,
    ...loadProgress(db, decisions, lesson),
    enrolled: decisions.enrolled,
    currentUserId,
    ...neighbours(course, lesson.id),
    ...loadQuiz(db, lesson.id, currentUserId),
    ...(await loadStudentExtras(db, currentUserId, lesson.id)),
    canModerate: decisions.manage.allowed,
    instructorName: instructor?.name ?? "your instructor",
  };
}

/**
 * Everything the lesson page shows, for someone the permissions module has
 * already found the course for. Null when the lesson or its module is gone.
 */
export async function loadLessonPage(
  db: Db,
  decisions: FoundDecisions,
  lessonId: number
) {
  const course = getCourseWithDetails(db, decisions.course.id);
  const lesson = getLessonById(db, lessonId);
  const mod = lesson ? getModuleById(db, lesson.moduleId) : undefined;
  if (!course || !lesson || !mod) return null;

  const outline = {
    course: { id: course.id, title: course.title, slug: course.slug },
    curriculum: toCurriculum(course),
    module: { id: mod.id, title: mod.title },
  };

  // Someone who can't view the content gets the lesson's title, its module and
  // the course outline — never the body, video or quiz — plus the reason, so
  // the page can show the right call to action.
  if (!decisions.view.allowed) {
    const lockedReason: DenialReason = decisions.view.reason;
    return {
      view: "locked" as const,
      ...outline,
      lesson: { id: lesson.id, title: lesson.title },
      enrolled: decisions.enrolled,
      lockedReason,
    };
  }

  return { ...outline, ...(await fullPage(db, decisions, { course, lesson })) };
}
