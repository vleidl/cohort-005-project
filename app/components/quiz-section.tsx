import { useState, useEffect } from "react";
import type { useFetcher } from "react-router";
import { toast } from "sonner";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import { HelpCircle, Trophy, RotateCcw } from "lucide-react";
import { QuizResultCard, type Quiz } from "~/components/quiz-result";
import type { QuizResult } from "~/modules/lesson-viewer";

type Answers = Record<number, number>;
type QuizFetcher = ReturnType<typeof useFetcher>;

function PassedQuizCard({
  quiz,
  bestScore,
  onRetake,
}: {
  quiz: Quiz;
  bestScore: number;
  onRetake: () => void;
}) {
  return (
    <Card className="mb-8">
      <CardContent className="p-6">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Trophy className="size-5 text-green-600" />
            <span className="font-medium">{quiz.title}</span>
            <span className="text-sm text-muted-foreground">
              — Best score: {Math.round(bestScore * 100)}%
            </span>
          </div>
          <Button variant="outline" size="sm" onClick={onRetake}>
            <RotateCcw className="mr-2 size-4" />
            Retake
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function QuestionInput({
  question,
  number,
  selected,
  onSelect,
}: {
  question: Quiz["questions"][number];
  number: number;
  selected: number | undefined;
  onSelect: (optionId: number) => void;
}) {
  return (
    <div className="rounded-lg border p-4">
      <p className="mb-3 font-medium">
        {number}. {question.questionText}
      </p>
      <div className="space-y-2">
        {question.options.map((option) => (
          <label
            key={option.id}
            className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 hover:bg-muted"
          >
            <input
              type="radio"
              name={`question-${question.id}`}
              value={option.id}
              checked={selected === option.id}
              onChange={() => onSelect(option.id)}
              className="size-4 accent-primary"
            />
            <span className="text-sm">{option.optionText}</span>
          </label>
        ))}
      </div>
    </div>
  );
}

function QuizForm({
  quiz,
  quizFetcher,
  isSubmitting,
  answers,
}: {
  quiz: Quiz;
  quizFetcher: QuizFetcher;
  isSubmitting: boolean;
  answers: {
    selected: Answers;
    select: (questionId: number, optionId: number) => void;
    onSubmit: () => void;
  };
}) {
  const allAnswered = quiz.questions.every(
    (q) => answers.selected[q.id] !== undefined
  );
  return (
    <quizFetcher.Form method="post" onSubmit={answers.onSubmit}>
      <input type="hidden" name="intent" value="submit-quiz" />
      <input type="hidden" name="quizId" value={quiz.id} />
      <div className="space-y-6">
        {quiz.questions.map((question, qIndex) => (
          <QuestionInput
            key={question.id}
            question={question}
            number={qIndex + 1}
            selected={answers.selected[question.id]}
            onSelect={(optionId) => answers.select(question.id, optionId)}
          />
        ))}
      </div>
      <div className="mt-6">
        <Button type="submit" disabled={!allAnswered || isSubmitting}>
          {isSubmitting ? "Submitting..." : "Submit Quiz"}
        </Button>
        {!allAnswered && (
          <p className="mt-2 text-sm text-muted-foreground">
            Please answer all questions before submitting.
          </p>
        )}
      </div>
    </quizFetcher.Form>
  );
}

function QuizFormCard(props: Parameters<typeof QuizForm>[0]) {
  const { quiz } = props;
  return (
    <Card className="mb-8">
      <CardContent className="p-6">
        <div className="mb-4 flex items-center gap-2">
          <HelpCircle className="size-5 text-primary" />
          <h2 className="text-xl font-semibold">{quiz.title}</h2>
        </div>
        <p className="mb-6 text-sm text-muted-foreground">
          Answer all questions and submit. Passing score:{" "}
          {Math.round(quiz.passingScore * 100)}%.
        </p>
        <QuizForm {...props} />
      </CardContent>
    </Card>
  );
}

function useResultToast(quizResult: QuizResult | null, retaking: boolean) {
  useEffect(() => {
    if (!quizResult || retaking) return;
    const score = Math.round(quizResult.score * 100);
    if (quizResult.passed) {
      toast.success(`Quiz passed! Score: ${score}%`);
    } else {
      toast.error(`Quiz not passed. Score: ${score}%`);
    }
  }, [quizResult, retaking]);
}

type QuizSectionProps = {
  quiz: Quiz;
  bestAttempt: { score: number; passed: boolean } | null;
  quizResult: QuizResult | null;
  quizFetcher: QuizFetcher;
  isSubmitting: boolean;
};

export function QuizSection({
  quiz,
  bestAttempt,
  quizResult,
  quizFetcher,
  isSubmitting,
}: QuizSectionProps) {
  const [selectedAnswers, setSelectedAnswers] = useState<Answers>({});
  const [showQuiz, setShowQuiz] = useState(!bestAttempt?.passed);
  const [retaking, setRetaking] = useState(false);
  useResultToast(quizResult, retaking);

  if (quizResult && !retaking) {
    return (
      <QuizResultCard
        quiz={quiz}
        result={quizResult}
        onRetake={() => {
          setSelectedAnswers({});
          setRetaking(true);
        }}
      />
    );
  }

  if (!showQuiz && bestAttempt?.passed) {
    return (
      <PassedQuizCard
        quiz={quiz}
        bestScore={bestAttempt.score}
        onRetake={() => setShowQuiz(true)}
      />
    );
  }

  return (
    <QuizFormCard
      quiz={quiz}
      quizFetcher={quizFetcher}
      isSubmitting={isSubmitting}
      answers={{
        selected: selectedAnswers,
        select: (questionId, optionId) =>
          setSelectedAnswers((prev) => ({ ...prev, [questionId]: optionId })),
        onSubmit: () => setRetaking(false),
      }}
    />
  );
}
