import { Button, ErrorBox, Loading } from '@/shared/ui';
import type { RequestForm } from '../hooks/useRequestForm';
import { outputLabel } from '../lib/interpretation';
import { missingLabels, type FieldErrors } from '../lib/validation';
import { PointChips } from './PointChips';
import { QuestionList } from './QuestionList';

type InterpretationState = 'waiting' | 'loading' | 'error' | 'ready';

function stateOf(form: RequestForm): InterpretationState {
  if (!form.confirmedRequest) return 'waiting';
  if (form.interpretation.isFetching) return 'loading';
  if (form.interpretation.isError) return 'error';
  return form.interpretationComplete ? 'ready' : 'waiting';
}

/** 해석 진행 상태: 확정 대기 · 해석 중 · 오류 · 완료 */
function InterpretationStatus({ form }: { form: RequestForm }) {
  const { interpretation, result } = form;
  if (!form.confirmedRequest)
    return (
      <div className="interpretation-pending" role="status">
        <span aria-hidden="true">↵</span>
        <b>요청 확정을 기다리고 있어요</b>
        <p>매뉴얼 업로드 후 문장을 작성하고 Enter 또는 ‘요청 확정’을 눌러 주세요.</p>
      </div>
    );
  if (interpretation.isFetching)
    return (
      <>
        <Loading />
        <p className="ab-muted" role="status">
          확정한 요청을 이해하고 있어요…
        </p>
      </>
    );
  if (interpretation.error)
    return <ErrorBox error={interpretation.error} retry={() => interpretation.refetch()} />;
  if (result)
    return (
      <>
        <p className="interpretation-complete" role="status">
          ✓ 요청 이해 완료
        </p>
        <p className="ab-muted">
          {result.docType} · {result.pages}쪽 · {result.tableRows}행
        </p>
      </>
    );
  return <p className="ab-muted">요청 해석을 완료한 뒤 연동을 시작할 수 있어요.</p>;
}

/**
 * 오른쪽 "요청 이해 결과": 해석 상태, 연결할 값 칩, 되묻기, 만들어질 결과, 남은 필수 항목, 연동 시작.
 * "연동 시작"은 늘 누를 수 있고, 빠진 칸이 있으면 그 칸에 오류를 붙여 알린다(접수 중에만 막는다).
 */
export function RequestSummary({
  form,
  errors,
  ready,
  submitting,
  submitError,
  onSubmit,
}: {
  form: RequestForm;
  errors: FieldErrors;
  /** 빠진 칸 없이 바로 시작할 수 있는지 */
  ready: boolean;
  submitting: boolean;
  submitError: unknown;
  onSubmit: () => void;
}) {
  const { input, interpretationComplete } = form;
  const missing = missingLabels(input, interpretationComplete);
  const state = stateOf(form);
  return (
    <aside
      className={`ab-card ab-summary ${!form.confirmedRequest ? 'interpretation-waiting' : ''}`}
      aria-label="요청 이해 결과"
      aria-busy={state === 'loading'}
      data-interpretation-state={state}
    >
      <p className="ab-kicker">INTERPRETATION</p>
      <h2>요청 이해 · 만들어질 결과</h2>
      <InterpretationStatus form={form} />
      <fieldset
        className="interpretation-options"
        disabled={!interpretationComplete || submitting}
        aria-label="요청 이해 설정"
      >
        <PointChips
          chips={form.chips}
          wanted={input.wanted}
          result={form.result}
          onToggle={form.toggleWanted}
          errors={errors}
        />
        <QuestionList questions={form.questions} answers={input.answers} onAnswer={form.answer} />
        {interpretationComplete && <p className="ab-muted">{outputLabel(input.targetBms)}</p>}
      </fieldset>
      <ErrorBox error={submitError} />
      <p className="ab-muted" id="request-submit-status">
        {missing.length
          ? '필수: ' + missing.join(' · ')
          : !interpretationComplete
            ? '요청을 확정하고 해석 완료를 기다려 주세요.'
            : '필수 입력 · 요청 이해 완료'}
        {form.unanswered ? ` · 질문 ${form.unanswered}개 남음` : ''}
      </p>
      <Button
        primary
        disabled={submitting}
        // 아직 시작할 수 없어도 누를 수 있게 둔다 — 누르면 빠진 칸을 알리고 그 칸으로 간다
        aria-disabled={!ready || undefined}
        aria-describedby="request-submit-status"
        onClick={onSubmit}
      >
        {submitting ? '접수 중…' : '연동 시작 →'}
      </Button>
    </aside>
  );
}
