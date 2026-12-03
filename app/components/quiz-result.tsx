import {
  CheckCircle2,
  HelpCircle,
  RotateCcw,
  Trophy,
  XCircle,
} from "lucide-react";
import { Button } from "~/components/ui/button";
import { Card, CardContent } from "~/components/ui/card";
import type { FullLessonPage, QuizResult } from "~/modules/lesson-viewer";

export type Quiz = NonNullable<FullLessonPage["quiz"]>;
type Question = Quiz["questions"][number];

type QuestionResult = QuizResult["questionResults"][number];

function ResultSummary({ result }: { result: QuizResult }) {
  return (
    <div
      className={`mb-6 rounded-lg p-4 ${result.passed ? "bg-green-50 dark:bg-green-950" : "bg-red-50 dark:bg-red-950"}`}
    >
      <div className="flex items-center gap-3">
        {result.passed ? (
          <Trophy className="size-8 text-green-600" />
        ) : (
          <XCircle className="size-8 text-red-600" />
        )}
        <div>
          <p
            className={`text-lg font-semibold ${result.passed ? "text-green-700 dark:text-green-400" : "text-red-700 dark:text-red-400"}`}
          >
            {result.passed ? "You passed!" : "Not quite — try again!"}
          </p>
          <p className="text-sm text-muted-foreground">
            Score: {result.totalCorrect}/{result.totalQuestions} (
            {Math.round(result.score * 100)}%) — Grade: {result.grade}
          </p>
        </div>
      </div>
    </div>
  );
}

function OptionResult({
  option,
  result,
}: {
  option: Question["options"][number];
  result: QuestionResult | undefined;
}) {
  const isSelected = result?.selectedOptionId === option.id;
  const isCorrect = result?.correctOptionId === option.id;
  let className = "text-sm";
  if (isCorrect) className += " font-medium text-green-700 dark:text-green-400";
  else if (isSelected && !result?.correct)
    className += " text-red-600 dark:text-red-400 line-through";
  return (
    <p className={className}>
      {isCorrect ? "✓ " : isSelected ? "✗ " : "  "}
      {option.optionText}
    </p>
  );
}

function QuestionResultRow({
  question,
  number,
  result,
}: {
  question: Question;
  number: number;
  result: QuestionResult | undefined;
}) {
  return (
    <div className="rounded-lg border p-4">
      <div className="mb-2 flex items-start gap-2">
        {result?.correct ? (
          <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-green-600" />
        ) : (
          <XCircle className="mt-0.5 size-5 shrink-0 text-red-600" />
        )}
        <p className="font-medium">
          {number}. {question.questionText}
        </p>
      </div>
      <div className="ml-7 space-y-1">
        {question.options.map((option) => (
          <OptionResult key={option.id} option={option} result={result} />
        ))}
      </div>
    </div>
  );
}

/** The graded attempt: summary, each question marked, and a retake if failed. */
export function QuizResultCard({
  quiz,
  result,
  onRetake,
}: {
  quiz: Quiz;
  result: QuizResult;
  onRetake: () => void;
}) {
  return (
    <Card className="mb-8">
      <CardContent className="p-6">
        <div className="mb-4 flex items-center gap-2">
          <HelpCircle className="size-5 text-primary" />
          <h2 className="text-xl font-semibold">{quiz.title}</h2>
        </div>
        <ResultSummary result={result} />
        <div className="space-y-4">
          {quiz.questions.map((question, qIndex) => (
            <QuestionResultRow
              key={question.id}
              question={question}
              number={qIndex + 1}
              result={result.questionResults.find(
                (r) => r.questionId === question.id
              )}
            />
          ))}
        </div>
        {!result.passed && (
          <div className="mt-6">
            <Button variant="outline" onClick={onRetake}>
              <RotateCcw className="mr-2 size-4" />
              Retake Quiz
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
