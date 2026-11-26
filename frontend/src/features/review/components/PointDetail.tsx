import { useRef, useState, type FormEvent } from 'react';
import { Button, Empty, ErrorBox, Loading, StatusBadge } from '@/shared/ui';
import type { Point, Schema } from '@/types/api';
import { useEvidence } from '../api/useEvidence';
import { WORD_ORDERS, changesFromForm, scaleOf } from '../lib/points';

type Evidence = Schema<'Evidence'>;

/** 매뉴얼 근거: 원문 인용, 쪽 그림(크게 보기) 또는 근거 셀 위치, AI · 코드 · Textract 판독 */
function EvidenceBody({
  evidence,
  onOpenImage,
}: {
  evidence: Evidence | undefined;
  onOpenImage: () => void;
}) {
  return (
    <>
      <blockquote>{evidence?.text}</blockquote>
      {evidence?.pageImageUrl ? (
        <Button onClick={onOpenImage}>근거 표 크게 보기 ↗</Button>
      ) : (
        evidence && (
          // Excel 같은 문서는 쪽 그림이 없다 — 근거 셀 위치(시트 · 줄)를 글로 보여 준다
          <p className="ab-muted" data-testid="evidence-cell">
            근거 셀: {evidence.sheet ?? `p.${evidence.page}`} · {evidence.row ?? '—'}행
          </p>
        )
      )}
      <div className="ab-readers">
        <div>
          <b>AI 판독</b>
          <span>{evidence?.aiRead}</span>
        </div>
        <div>
          <b>코드 추출</b>
          <span>{evidence?.codeRead}</span>
        </div>
        {evidence?.textractRead && (
          <div>
            <b>Textract</b>
            <span>{evidence.textractRead}</span>
          </div>
        )}
      </div>
    </>
  );
}

/** 변환 설정 수정 폼(배율 · 단위 · 두 칸 순서) */
function EditForm({
  point,
  saving,
  onSave,
  onCancel,
}: {
  point: Point;
  saving: boolean;
  onSave: (changes: Schema<'ReviewChanges'>) => Promise<unknown>;
  onCancel: () => void;
}) {
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    onSave(changesFromForm(new FormData(e.currentTarget))).catch(() => {});
  }
  return (
    <form onSubmit={submit}>
      <div className="ab-fields">
        <label>
          배율
          <input
            name="scale"
            type="number"
            step="any"
            min="0.000000001"
            required
            defaultValue={scaleOf(point.transform.expr)}
          />
        </label>
        <label>
          단위
          <input name="unit" defaultValue={point.unit ?? ''} />
        </label>
        <label>
          두 칸 순서
          <select name="wordOrder" defaultValue={point.source.wordOrder ?? 'ABCD'}>
            {WORD_ORDERS.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      <div className="ab-actions">
        <Button type="submit" primary disabled={saving}>
          수정 저장
        </Button>
        <Button type="button" onClick={onCancel}>
          취소
        </Button>
      </div>
    </form>
  );
}

/** 확인 필요 항목의 검토: 확인 체크 · 메모 · 확인 완료 또는 변환 설정 수정으로 */
function ItemReview({
  point,
  saving,
  confirmed,
  onConfirmedChange,
  note,
  onNoteChange,
  onSave,
  onEdit,
}: {
  point: Point;
  saving: boolean;
  confirmed: boolean;
  onConfirmedChange: (confirmed: boolean) => void;
  note: string;
  onNoteChange: (note: string) => void;
  onSave: () => void;
  onEdit: () => void;
}) {
  const pending = point.reviewStatus === 'pending';
  return (
    <div className="ab-itemreview">
      <label className="ab-check">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => onConfirmedChange(e.target.checked)}
        />
        근거와 변환 설정을 확인했어요.
      </label>
      <input
        aria-label="검토 메모"
        value={note}
        onChange={(e) => onNoteChange(e.target.value)}
        placeholder="검토 메모 (선택)"
      />
      <div className="ab-actions">
        <Button primary disabled={!confirmed || saving || !pending} onClick={onSave}>
          {pending ? '이 항목 확인 완료' : '항목 승인 완료 ✓'}
        </Button>
        <Button onClick={onEdit}>변환 설정 수정</Button>
      </div>
    </div>
  );
}

/**
 * 오른쪽 상세: 고른 포인트의 매뉴얼 근거(B1), 지금 변환 설정, 확인 필요 항목이면 검토(B2) 또는 수정.
 * 포인트가 바뀌면 부모가 key로 새로 그려 확인 · 메모를 비운다.
 */
export function PointDetail({
  jobId,
  point,
  readonly,
  editing,
  saving,
  onEditingChange,
  onSave,
}: {
  jobId: string;
  point: Point | undefined;
  readonly: boolean;
  editing: boolean;
  saving: boolean;
  onEditingChange: (editing: boolean) => void;
  /** changes가 null이면 "확인 완료", 아니면 사람 수정 */
  onSave: (changes: Schema<'ReviewChanges'> | null, note: string) => Promise<unknown>;
}) {
  const evidence = useEvidence(jobId, point?.pointId);
  const imageDialog = useRef<HTMLDialogElement>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('');
  /** 저장하면 확인 체크를 푼다(메모는 남긴다). 실패는 위쪽 ErrorBox가 보인다 */
  function save(changes: Schema<'ReviewChanges'> | null) {
    return onSave(changes, note).then(() => setConfirmed(false));
  }
  if (!point)
    return (
      <section className="ab-card ab-evidence">
        <Empty>선택할 포인트가 없습니다.</Empty>
      </section>
    );
  const e = evidence.data;
  return (
    <section className="ab-card ab-evidence">
      <div className="ab-cardhead">
        <p className="ab-kicker">MANUAL EVIDENCE</p>
        <StatusBadge>
          {e?.sheet ? `${e.sheet} 시트` : `p.${point.evidence.page}`} · {point.evidence.row ?? '—'}
          행
        </StatusBadge>
      </div>
      <h2>{point.labelKo}의 근거</h2>
      <ErrorBox error={evidence.error} retry={() => evidence.refetch()} />
      {evidence.isPending ? (
        <Loading />
      ) : (
        <EvidenceBody evidence={e} onOpenImage={() => imageDialog.current?.showModal()} />
      )}
      <div className="ab-transform">
        <span>현재 설정 · {point.source.wordOrder}</span>
        <code>
          {point.transform.expr} → {point.unit}
        </code>
      </div>
      {point.confidence === 'review' &&
        !readonly &&
        (editing ? (
          <EditForm
            point={point}
            saving={saving}
            onSave={save}
            onCancel={() => onEditingChange(false)}
          />
        ) : (
          <ItemReview
            point={point}
            saving={saving}
            confirmed={confirmed}
            onConfirmedChange={setConfirmed}
            note={note}
            onNoteChange={setNote}
            onSave={() => void save(null).catch(() => {})}
            onEdit={() => onEditingChange(true)}
          />
        ))}
      <dialog className="ab-dialog manual-dialog" ref={imageDialog} aria-label="근거 표 크게 보기">
        <h2>
          매뉴얼 p.{e?.page} · {e?.row}행
        </h2>
        {e?.pageImageUrl && <img src={e.pageImageUrl} alt={'근거 쪽 이미지: ' + e.text} />}
        <Button onClick={() => imageDialog.current?.close()}>닫기</Button>
      </dialog>
    </section>
  );
}
