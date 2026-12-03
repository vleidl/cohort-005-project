import { useState } from "react";
import { Link } from "react-router";
import { CheckCircle2, ChevronDown, Circle, PlayCircle } from "lucide-react";
import { cn } from "~/lib/utils";
import { LessonProgressStatus } from "~/db/schema";

type CurriculumModule = {
  id: number;
  title: string;
  lessons: Array<{ id: number; title: string }>;
};

type SidebarProgress = {
  courseSlug: string;
  currentLessonId: number;
  lessonProgressMap: Record<number, string>;
  enrolled: boolean;
};

function LessonStatusIcon({
  status,
  enrolled,
}: {
  status: string | undefined;
  enrolled: boolean;
}) {
  if (enrolled && status === LessonProgressStatus.Completed) {
    return <CheckCircle2 className="size-3.5 shrink-0 text-green-500" />;
  }
  if (enrolled && status === LessonProgressStatus.InProgress) {
    return <PlayCircle className="size-3.5 shrink-0 text-blue-500" />;
  }
  return <Circle className="size-3.5 shrink-0" />;
}

function SidebarLesson({
  lesson,
  progress,
}: {
  lesson: { id: number; title: string };
  progress: SidebarProgress;
}) {
  const isCurrent = lesson.id === progress.currentLessonId;
  return (
    <li>
      <Link
        to={`/courses/${progress.courseSlug}/lessons/${lesson.id}`}
        className={cn(
          "flex items-center gap-2 rounded-md px-3 py-1.5 text-sm transition-colors",
          isCurrent
            ? "bg-primary/10 font-medium text-primary"
            : "text-muted-foreground hover:bg-muted hover:text-foreground"
        )}
      >
        <LessonStatusIcon
          status={progress.lessonProgressMap[lesson.id]}
          enrolled={progress.enrolled}
        />
        <span className="truncate">{lesson.title}</span>
      </Link>
    </li>
  );
}

function SidebarModule({
  mod,
  isExpanded,
  onToggle,
  progress,
}: {
  mod: CurriculumModule;
  isExpanded: boolean;
  onToggle: () => void;
  progress: SidebarProgress;
}) {
  return (
    <div className="mb-1">
      <button
        onClick={onToggle}
        className="flex w-full items-center gap-2 rounded-md px-3 py-2 text-sm font-medium text-foreground/80 hover:bg-muted"
      >
        <ChevronDown
          className={cn(
            "size-4 shrink-0 transition-transform",
            !isExpanded && "-rotate-90"
          )}
        />
        <span className="flex-1 text-left">{mod.title}</span>
      </button>

      {isExpanded && (
        <ul className="ml-4 space-y-0.5 py-1">
          {mod.lessons.map((l) => (
            <SidebarLesson key={l.id} lesson={l} progress={progress} />
          ))}
        </ul>
      )}
    </div>
  );
}

/** The modules that start expanded: the one holding the current lesson. */
function useExpandedModules(
  curriculum: CurriculumModule[],
  currentLessonId: number
) {
  const [expandedModules, setExpandedModules] = useState<Set<number>>(() => {
    const currentModuleId = curriculum.find((m) =>
      m.lessons.some((l) => l.id === currentLessonId)
    )?.id;
    return new Set(currentModuleId ? [currentModuleId] : []);
  });

  function toggleModule(moduleId: number) {
    setExpandedModules((prev) => {
      const next = new Set(prev);
      if (next.has(moduleId)) {
        next.delete(moduleId);
      } else {
        next.add(moduleId);
      }
      return next;
    });
  }

  return { expandedModules, toggleModule };
}

export function CurriculumSidebar({
  course,
  curriculum,
  currentLessonId,
  lessonProgressMap,
  enrolled,
}: {
  course: { id: number; title: string; slug: string };
  curriculum: CurriculumModule[];
  currentLessonId: number;
  lessonProgressMap: Record<number, string>;
  enrolled: boolean;
}) {
  const { expandedModules, toggleModule } = useExpandedModules(
    curriculum,
    currentLessonId
  );
  const progress: SidebarProgress = {
    courseSlug: course.slug,
    currentLessonId,
    lessonProgressMap,
    enrolled,
  };

  return (
    <aside className="hidden w-72 shrink-0 border-r border-border lg:block">
      <div className="sticky top-0 flex h-screen flex-col overflow-y-auto">
        <div className="border-b border-border p-4">
          <Link
            to={`/courses/${course.slug}`}
            className="text-sm font-semibold hover:text-primary"
          >
            {course.title}
          </Link>
        </div>

        <nav className="flex-1 p-2">
          {curriculum.map((mod) => (
            <SidebarModule
              key={mod.id}
              mod={mod}
              isExpanded={expandedModules.has(mod.id)}
              onToggle={() => toggleModule(mod.id)}
              progress={progress}
            />
          ))}
        </nav>
      </div>
    </aside>
  );
}
