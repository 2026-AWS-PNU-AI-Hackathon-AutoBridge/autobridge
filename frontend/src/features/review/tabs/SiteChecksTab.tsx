import type { SiteCheck } from '../lib/points';

/** 현장 확인 · 인계 체크리스트 탭. 승인 전에는 고를 수 있고, 승인 뒤에는 서버에 남은 체크를 읽기만 한다 */
export function SiteChecksTab({
  checks,
  saved,
  readonly,
  onToggle,
}: {
  checks: SiteCheck[];
  /** 승인 때 서버에 저장된 체크인지 */
  saved: boolean;
  readonly: boolean;
  onToggle: (id: string, checked: boolean) => void;
}) {
  return (
    <section className="ab-card ab-sitechecks">
      <h2>현장 확인 · 인계 체크리스트</h2>
      <p>
        체크는 실제 현장 검증 완료를 의미하지 않습니다.{' '}
        {saved
          ? '승인 때 서버에 저장된 체크입니다.'
          : '최종 승인 때 이 체크가 작업 기록에 함께 저장됩니다.'}
      </p>
      {checks.map((c) => (
        <label className="ab-check" key={c.id}>
          <input
            type="checkbox"
            disabled={readonly || saved}
            checked={c.checked}
            onChange={(e) => onToggle(c.id, e.target.checked)}
          />
          {c.label}
        </label>
      ))}
    </section>
  );
}
