import { Button, ErrorBox } from '@/shared/ui';
import type { FieldErrors } from '../lib/validation';
import { FieldError, requiredProps } from './FieldError';

export const EXAMPLE_REQUEST = '전압, 전류, 순시 전력, 누적 전력량을 BMS에 연결해 줘';
const HELP_ID = 'request-confirmation-help';

/** 원하는 연동 요청 문장 · 요청 확정(Enter) · 예시 문장 · 음성 요청 */
export function RequestText({
  value,
  onChange,
  onConfirm,
  confirmError,
  canConfirm,
  uploading,
  recording,
  onToggleVoice,
  errors,
}: {
  value: string;
  onChange: (value: string) => void;
  onConfirm: () => void;
  /** 요청 확정을 누를 수 없었던 이유 */
  confirmError: string;
  canConfirm: boolean;
  uploading: boolean;
  recording: boolean;
  onToggleVoice: () => void;
  errors: FieldErrors;
}) {
  const field = requiredProps('request', errors);
  return (
    <>
      <div className="ab-label">
        <label htmlFor={field.id}>원하는 연동 요청 *</label>
        <textarea
          {...field}
          aria-describedby={[field['aria-describedby'], HELP_ID].filter(Boolean).join(' ')}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            // 한글 조합 중 Enter(229)는 글자 확정이라 요청 확정으로 보지 않는다
            if (
              e.key !== 'Enter' ||
              e.shiftKey ||
              e.nativeEvent.isComposing ||
              e.nativeEvent.keyCode === 229
            )
              return;
            e.preventDefault();
            onConfirm();
          }}
          placeholder="전압, 전류, 전력, 전력량을 연결해 줘"
        />
        <FieldError field="request" errors={errors} />
      </div>
      <p id={HELP_ID} className="ab-muted">
        Enter로 요청 확정 · Shift+Enter로 줄바꿈. 문장을 수정하면 다시 확정해 주세요.
      </p>
      <ErrorBox error={confirmError || null} />
      <div className="ab-actions">
        <Button primary disabled={!canConfirm} onClick={onConfirm}>
          요청 확정
        </Button>
        <Button onClick={() => onChange(EXAMPLE_REQUEST)}>예시 문장</Button>
        <Button disabled={uploading} onClick={onToggleVoice}>
          {recording ? '녹음 종료' : '음성 요청'}
        </Button>
      </div>
    </>
  );
}
