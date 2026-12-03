import { useFetcher } from "react-router";
import { Lock, MessageSquare, NotebookPen } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "~/components/ui/tabs";
import { Textarea } from "~/components/ui/textarea";
import {
  CommentThread,
  type RenderedComment,
} from "~/components/comment-thread";
import { formatRelativeTime } from "~/lib/utils";
import {
  lessonPanelTabs,
  type LessonPanelTab,
  type LessonPanelTabId,
} from "~/modules/lesson-panel";

export type LessonNoteData = { body: string; updatedAt: string } | null;

const tabIcons: Record<LessonPanelTabId, typeof MessageSquare> = {
  discussion: MessageSquare,
  notes: NotebookPen,
};

export function LessonPanel({
  comments,
  currentUserId,
  canModerate,
  instructorName,
  note,
}: {
  comments: RenderedComment[];
  currentUserId: number | null;
  canModerate: boolean;
  instructorName: string;
  note: LessonNoteData;
}) {
  const tabs = lessonPanelTabs({ comments, signedIn: currentUserId !== null });

  return (
    <Card className="mb-8">
      <CardContent className="px-6">
        <Tabs defaultValue={tabs[0].id} className="gap-4">
          <LessonPanelTabList tabs={tabs} />

          {/* Kept mounted so a half-written note or comment survives a tab switch */}
          <TabsContent
            value="discussion"
            forceMount
            className="data-[state=inactive]:hidden"
          >
            <CommentThread
              comments={comments}
              currentUserId={currentUserId}
              canModerate={canModerate}
              canPost
              instructorName={instructorName}
            />
          </TabsContent>

          {tabs.some((tab) => tab.id === "notes") && (
            <TabsContent
              value="notes"
              forceMount
              className="data-[state=inactive]:hidden"
            >
              <LessonNoteForm note={note} />
            </TabsContent>
          )}
        </Tabs>
      </CardContent>
    </Card>
  );
}

function LessonPanelTabList({ tabs }: { tabs: LessonPanelTab[] }) {
  return (
    <TabsList className="h-auto flex-wrap">
      {tabs.map((tab) => {
        const Icon = tabIcons[tab.id];
        return (
          <TabsTrigger key={tab.id} value={tab.id} className="px-3 py-1.5">
            <Icon />
            {tab.label}
          </TabsTrigger>
        );
      })}
    </TabsList>
  );
}

function LessonNoteForm({ note }: { note: LessonNoteData }) {
  const fetcher = useFetcher<{ ok: boolean; error?: string }>();
  const isSaving = fetcher.state !== "idle";
  const error = fetcher.data?.error;

  return (
    <fetcher.Form method="post" className="space-y-3">
      <input type="hidden" name="intent" value="save-note" />
      <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
        <Lock className="size-3.5" />
        Private to you. Nobody else can read your notes.
      </p>
      <Textarea
        name="body"
        rows={6}
        defaultValue={note?.body ?? ""}
        placeholder="Jot down what you want to remember from this lesson..."
        aria-label="Your notes"
        className="resize-y"
      />
      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={isSaving}>
          {isSaving ? "Saving..." : "Save note"}
        </Button>
        {error && <span className="text-sm text-red-600">{error}</span>}
        {!error && note && (
          <span
            suppressHydrationWarning
            className="text-xs text-muted-foreground"
          >
            Last edited {formatRelativeTime(note.updatedAt)}
          </span>
        )}
      </div>
    </fetcher.Form>
  );
}
