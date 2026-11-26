import { Button, ErrorBox } from '@/shared/ui';
import { MANUAL_ACCEPT } from '../lib/fileType';
import type { FieldErrors } from '../lib/validation';
import { FieldError, requiredProps } from './FieldError';

export const MULTIPLE_FILES_MESSAGE =
  '매뉴얼은 한 번에 한 개만 올릴 수 있습니다. 주 매뉴얼 한 개를 선택해 주세요.';

/**
 * 매뉴얼 파일 고르기(끌어 놓기 · 파일 선택), 올리는 중 진행률, 업로드 오류. 업로드 오류는 이곳 한 곳에서만
 * 알린다(아래 요약 영역에는 작업 생성 오류만 둔다).
 */
export function ManualUpload({
  file,
  percent,
  uploading,
  uploaded,
  error,
  errors,
  onPick,
  onReject,
  onRemove,
  onRetry,
}: {
  file: File | null;
  percent: number;
  uploading: boolean;
  /** 서버에 올라가 docKey를 받았는지 */
  uploaded: boolean;
  error: unknown;
  errors: FieldErrors;
  onPick: (file: File) => void;
  onReject: (error: Error) => void;
  onRemove: () => void;
  onRetry: (file: File) => void;
}) {
  return (
    <>
      <div
        className="ab-drop"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          if (e.dataTransfer.files.length > 1) return onReject(Error(MULTIPLE_FILES_MESSAGE));
          const dropped = e.dataTransfer.files[0];
          if (dropped) onPick(dropped);
        }}
      >
        <b>매뉴얼 PDF · Excel · BACnet CSV</b>
        <small>문서 1개 · 최대 30MB</small>
        <label className="ab-button">
          파일 선택
          <input
            type="file"
            accept={MANUAL_ACCEPT}
            aria-label="매뉴얼 파일 선택"
            disabled={uploading}
            {...requiredProps('manual', errors)}
            onChange={(e) => {
              const picked = e.target.files?.[0];
              if (picked) onPick(picked);
              e.target.value = '';
            }}
          />
        </label>
      </div>
      <FieldError field="manual" errors={errors} />
      {file && (
        <div className="ab-filelist">
          <div>
            <span>
              {file.name} · {percent}% {uploaded ? '업로드 완료' : ''}
            </span>
            <Button disabled={uploading} onClick={onRemove}>
              제거
            </Button>
          </div>
        </div>
      )}
      {uploading && <progress max={100} value={percent} aria-label="매뉴얼 업로드 진행률" />}
      <ErrorBox error={error} />
      {!!error && file && <Button onClick={() => onRetry(file)}>업로드 다시 시도</Button>}
    </>
  );
}
