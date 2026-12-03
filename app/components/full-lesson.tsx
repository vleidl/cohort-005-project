import { useState, useEffect, useCallback } from "react";
import { useFetcher } from "react-router";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { Clock, Bookmark, BookmarkCheck, Github } from "lucide-react";
import { formatDuration } from "~/lib/utils";
import { YouTubePlayer } from "~/components/youtube-player";
import { LessonPanel } from "~/components/lesson-panel";
import { CurriculumSidebar } from "~/components/curriculum-sidebar";
import { QuizSection } from "~/components/quiz-section";
import { LessonBreadcrumb } from "~/components/lesson-breadcrumb";
import { LessonNavigation, MarkComplete } from "~/components/lesson-navigation";
import type { FullLessonPage } from "~/modules/lesson-viewer";

const AUTOPLAY_KEY = "cadence-autoplay";

function useAutoplay() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    try {
      setEnabled(localStorage.getItem(AUTOPLAY_KEY) === "true");
    } catch {
      /* silently fail */
    }
  }, []);

  const toggle = useCallback(() => {
    setEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(AUTOPLAY_KEY, String(next));
      } catch {
        /* silently fail */
      }
      return next;
    });
  }, []);

  return [enabled, toggle] as const;
}

type Lesson = FullLessonPage["lesson"];

function LessonHeader({
  lesson,
  signedIn,
  bookmarked,
}: {
  lesson: Lesson;
  signedIn: boolean;
  bookmarked: boolean;
}) {
  return (
    <>
      <div className="mb-2 flex items-start justify-between gap-3">
        <h1 className="text-3xl font-bold">{lesson.title}</h1>
        {signedIn && <BookmarkToggle bookmarked={bookmarked} />}
      </div>
      <div className="mb-6 flex items-center gap-3">
        {lesson.durationMinutes && (
          <div className="flex items-center gap-1 text-sm text-muted-foreground">
            <Clock className="size-4" />
            {formatDuration(lesson.durationMinutes, true, false, false)}
          </div>
        )}
        {lesson.githubRepoUrl && (
          <a
            href={lesson.githubRepoUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            <Button variant="outline" size="sm">
              <Github className="mr-1.5 size-4" />
              Open Code
            </Button>
          </a>
        )}
      </div>
    </>
  );
}

function LessonVideo({ data }: { data: FullLessonPage }) {
  const { lesson, enrolled, currentUserId } = data;
  const [autoplay, toggleAutoplay] = useAutoplay();
  if (!lesson.videoUrl) return null;
  return (
    <YouTubePlayer
      videoUrl={lesson.videoUrl}
      lessonId={lesson.id}
      title={lesson.title}
      startPosition={data.lastWatchPosition}
      durationMinutes={lesson.durationMinutes}
      watchProgress={data.watchProgress}
      trackingEnabled={enrolled && !!currentUserId}
      autoplay={autoplay}
      onToggleAutoplay={toggleAutoplay}
    />
  );
}

function LessonContent({
  contentHtml,
  hasVideo,
}: {
  contentHtml: string | null;
  hasVideo: boolean;
}) {
  if (contentHtml) {
    return (
      <div
        className="prose prose-neutral dark:prose-invert mb-8 max-w-none"
        // oxlint-disable-next-line react/no-danger -- the instructor wrote this Markdown
        dangerouslySetInnerHTML={{ __html: contentHtml }}
      />
    );
  }
  if (hasVideo) return null;
  return (
    <Card className="mb-8">
      <CardContent className="py-12 text-center text-muted-foreground">
        No content has been added to this lesson yet.
      </CardContent>
    </Card>
  );
}

function LessonQuiz({ data }: { data: FullLessonPage }) {
  const quizFetcher = useFetcher({ key: `quiz-${data.lesson.id}` });
  if (!data.quiz) return null;
  return (
    // Keyed by quiz so answers and the retake state don't carry to the next lesson.
    <QuizSection
      key={data.quiz.id}
      quiz={data.quiz}
      bestAttempt={data.bestAttempt}
      quizResult={quizFetcher.data?.quizResult ?? null}
      quizFetcher={quizFetcher}
      isSubmitting={quizFetcher.state !== "idle"}
    />
  );
}

/** What only an enrolled, signed-in Student sees: the quiz and completion. */
function StudentActions({ data }: { data: FullLessonPage }) {
  if (!data.enrolled || !data.currentUserId) return null;
  return (
    <>
      <LessonQuiz data={data} />
      <div className="mb-8">
        <MarkComplete
          courseSlug={data.course.slug}
          lessonId={data.lesson.id}
          lessonStatus={data.lessonStatus}
          nextLesson={data.nextLesson}
        />
      </div>
    </>
  );
}

export function FullLesson({ data }: { data: FullLessonPage }) {
  const { course, lesson } = data;

  return (
    <div className="flex">
      <CurriculumSidebar
        course={course}
        curriculum={data.curriculum}
        currentLessonId={lesson.id}
        lessonProgressMap={data.lessonProgressMap}
        enrolled={data.enrolled}
      />

      <div className="flex-1 p-6 lg:p-8">
        <LessonBreadcrumb
          course={course}
          mod={data.module}
          lessonTitle={lesson.title}
        />

        <div className="mx-auto max-w-4xl">
          <LessonHeader
            lesson={lesson}
            signedIn={!!data.currentUserId}
            bookmarked={data.bookmarked}
          />
          <LessonVideo data={data} />
          <LessonContent
            contentHtml={data.contentHtml}
            hasVideo={!!lesson.videoUrl}
          />
          <StudentActions data={data} />

          {/* Keyed by lesson so the uncontrolled note textarea and the open tab
              reset on navigation; otherwise lesson A's draft saves to lesson B. */}
          <LessonPanel
            key={lesson.id}
            comments={data.comments}
            currentUserId={data.currentUserId}
            canModerate={data.canModerate}
            instructorName={data.instructorName}
            note={data.note}
          />

          <LessonNavigation
            course={course}
            prevLesson={data.prevLesson}
            nextLesson={data.nextLesson}
          />
        </div>
      </div>
    </div>
  );
}

function BookmarkToggle({ bookmarked }: { bookmarked: boolean }) {
  const fetcher = useFetcher<{ ok: boolean }>();
  const isSaving = fetcher.state !== "idle";

  return (
    <fetcher.Form method="post">
      <input type="hidden" name="intent" value="toggle-bookmark" />
      <Button type="submit" variant="outline" size="sm" disabled={isSaving}>
        {bookmarked ? (
          <BookmarkCheck className="mr-1.5 size-4" />
        ) : (
          <Bookmark className="mr-1.5 size-4" />
        )}
        {bookmarked ? "Bookmarked" : "Bookmark"}
      </Button>
    </fetcher.Form>
  );
}
