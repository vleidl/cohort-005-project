import { useEffect } from "react";
import { Link, useFetcher, useNavigate } from "react-router";
import { CheckCircle2, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";
import { LessonProgressStatus } from "~/db/schema";
import type { FullLessonPage } from "~/modules/lesson-viewer";

type NeighbourLesson = FullLessonPage["nextLesson"];

function CompletedLesson({
  courseSlug,
  nextLesson,
}: {
  courseSlug: string;
  nextLesson: NeighbourLesson;
}) {
  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 text-green-600">
        <CheckCircle2 className="size-5" />
        <span className="font-medium">Lesson completed</span>
      </div>
      {nextLesson && (
        <Link to={`/courses/${courseSlug}/lessons/${nextLesson.id}`}>
          <Button variant="outline" size="sm">
            Up next: {nextLesson.title}
            <ChevronRight className="ml-1 size-4" />
          </Button>
        </Link>
      )}
    </div>
  );
}

function markCompleteLabel(nextLesson: NeighbourLesson, isMarking: boolean) {
  if (!nextLesson) {
    return (
      <>
        <CheckCircle2 className="mr-2 size-4" />
        {isMarking ? "Marking..." : "Mark as Complete"}
      </>
    );
  }
  if (isMarking) return "Completing...";
  return (
    <>
      Up next: {nextLesson.title}
      <ChevronRight className="ml-1 size-4" />
    </>
  );
}

/**
 * Marks the lesson complete, then moves on to the next lesson. Once complete
 * it says so and links to the next lesson instead.
 */
export function MarkComplete({
  courseSlug,
  lessonId,
  lessonStatus,
  nextLesson,
}: {
  courseSlug: string;
  lessonId: number;
  lessonStatus: string | null;
  nextLesson: NeighbourLesson;
}) {
  const fetcher = useFetcher({ key: `mark-complete-${lessonId}` });
  const navigate = useNavigate();
  const isMarking =
    fetcher.state !== "idle" &&
    fetcher.formData?.get("intent") === "mark-complete";
  const justCompleted = fetcher.data?.success;

  useEffect(() => {
    if (justCompleted && nextLesson) {
      navigate(`/courses/${courseSlug}/lessons/${nextLesson.id}`);
    }
  }, [justCompleted, nextLesson, courseSlug, navigate]);

  if (lessonStatus === LessonProgressStatus.Completed || justCompleted) {
    return <CompletedLesson courseSlug={courseSlug} nextLesson={nextLesson} />;
  }
  return (
    <fetcher.Form method="post">
      <input type="hidden" name="intent" value="mark-complete" />
      <Button disabled={isMarking}>
        {markCompleteLabel(nextLesson, isMarking)}
      </Button>
    </fetcher.Form>
  );
}

function NavLink({
  to,
  caption,
  title,
  direction,
  className,
}: {
  to: string;
  caption: string;
  title: string;
  direction: "back" | "forward";
  className?: string;
}) {
  return (
    <Link
      to={to}
      className={cn(
        "flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground",
        className
      )}
    >
      {direction === "back" && <ChevronLeft className="size-4" />}
      <div>
        <div className="text-xs text-muted-foreground">{caption}</div>
        <div className="font-medium text-foreground">{title}</div>
      </div>
      {direction === "forward" && <ChevronRight className="size-4" />}
    </Link>
  );
}

/** Previous and next lesson; after the last lesson, back to the course. */
export function LessonNavigation({
  course,
  prevLesson,
  nextLesson,
}: {
  course: { slug: string; title: string };
  prevLesson: NeighbourLesson;
  nextLesson: NeighbourLesson;
}) {
  const lessonPath = (id: number) => `/courses/${course.slug}/lessons/${id}`;
  return (
    <div className="flex items-center justify-between border-t pt-6">
      {prevLesson ? (
        <NavLink
          to={lessonPath(prevLesson.id)}
          caption="Previous"
          title={prevLesson.title}
          direction="back"
        />
      ) : (
        <div />
      )}
      {nextLesson ? (
        <NavLink
          to={lessonPath(nextLesson.id)}
          caption="Next"
          title={nextLesson.title}
          direction="forward"
          className="text-right"
        />
      ) : (
        <NavLink
          to={`/courses/${course.slug}`}
          caption="Back to"
          title={course.title}
          direction="forward"
        />
      )}
    </div>
  );
}
