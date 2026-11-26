import type { Schema } from '@/types/api';

/** A2 되묻기 질문. 답하지 않으면 서버 기본값을 쓴다 */
export function QuestionList({
  questions,
  answers,
  onAnswer,
}: {
  questions: Schema<'Question'>[];
  answers: { questionId: string; value: string }[];
  onAnswer: (questionId: string, value: string) => void;
}) {
  return (
    <>
      {questions.map((q) => (
        <div className="ab-question" key={q.questionId}>
          <b>{q.text}</b>
          <select
            aria-label={`되묻기 답: ${q.text}`}
            value={answers.find((a) => a.questionId === q.questionId)?.value ?? ''}
            onChange={(e) => onAnswer(q.questionId, e.target.value)}
          >
            <option value="">미응답 · 기본값 사용</option>
            {q.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      ))}
    </>
  );
}
