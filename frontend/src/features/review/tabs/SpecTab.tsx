import { Button, DataTable, Notice } from '@/shared/ui';
import type { Job } from '@/types/api';

/** 연동 설정서 탭: 포인트 · 주소 · 계산식 · 단위 표와 최종 PDF 내려받기 */
export function SpecTab({
  job,
  approved,
  downloading,
  onDownloadPdf,
}: {
  job: Job;
  approved: boolean;
  downloading: boolean;
  onDownloadPdf: () => void;
}) {
  const points = job.points ?? [];
  return (
    <section className="ab-card ab-guide">
      <h2>연동 설정서 · {job.device?.name}</h2>
      <p>
        {job.doc?.fileName} · {job.device?.floor} · {job.source}
      </p>
      <DataTable
        label="연동 설정서 포인트"
        headers={['포인트', '주소', '계산식', '단위']}
        rows={points.map((p) => [p.labelKo, p.source.address, p.transform.expr, p.unit])}
      />
      <Notice>통신 설정·현장 확인 사항·시험 결과는 최종 PDF에서 함께 확인하세요.</Notice>
      <Button disabled={!approved || downloading} onClick={onDownloadPdf}>
        ↓ PDF 내려받기
      </Button>
    </section>
  );
}
