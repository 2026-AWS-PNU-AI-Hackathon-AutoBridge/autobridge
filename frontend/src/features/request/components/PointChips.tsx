import type { Schema } from '@/types/api';
import type { Candidate } from '../lib/interpretation';
import { FIELD_ID, errorId, type FieldErrors } from '../lib/validation';
import { FieldError } from './FieldError';

/** A2 후보 포인트 칩. 켜진 칩이 A4 wanted가 된다. 요청 · 추천 · 후보를 글로도 구분한다 */
export function PointChips({
  chips,
  wanted,
  result,
  onToggle,
  errors,
}: {
  chips: Candidate[];
  wanted: string[];
  result: Schema<'Interpretation'> | undefined;
  onToggle: (pointId: string) => void;
  errors: FieldErrors;
}) {
  const invalid = !!errors.wanted;
  return (
    <>
      <div
        id={FIELD_ID.wanted}
        className="ab-chips"
        role="group"
        aria-label="연결할 값"
        tabIndex={-1}
        aria-describedby={invalid ? errorId('wanted') : undefined}
      >
        {chips.map(({ pointId: id, labelKo, recommended }) => {
          const requested = !!result?.wanted.some((point) => point.pointId === id);
          return (
            <button
              key={id}
              data-kind={requested ? 'requested' : 'recommended'}
              aria-pressed={wanted.includes(id)}
              onClick={() => onToggle(id)}
            >
              {labelKo} · {requested ? '요청' : recommended ? '추천' : '후보'}
            </button>
          );
        })}
      </div>
      <FieldError field="wanted" errors={errors} />
    </>
  );
}
