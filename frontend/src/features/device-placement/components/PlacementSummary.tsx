import { Button, ErrorBox } from '@/shared/ui';
import type { PlacementConnection, PlacementMetric } from '../placementReading';
import { SHOWN_POINTS, type PointSummary } from '../pointSummary';
import styles from '../DevicePlacementPage.module.css';

type Props = {
  deviceName: string;
  selected: boolean;
  metrics: PlacementMetric[];
  connection: PlacementConnection;
  points: PointSummary;
  saving: boolean;
  saveError: unknown;
  onFinish: () => void;
};

/** 오른쪽 요약: 최신 측정값(C2) · 연결 상태 · 승인된 포인트 · 위치 확정 버튼 */
export function PlacementSummary({
  deviceName,
  selected,
  metrics,
  connection,
  points,
  saving,
  saveError,
  onFinish,
}: Props) {
  return (
    <aside className={styles.summary} data-disabled={!selected} aria-label="연동 설비 요약">
      <h2>
        {deviceName} <span>연동 완료</span>
      </h2>
      <div className={styles.metrics}>
        {metrics.map((metric) => (
          <div key={metric.label}>
            <span>{metric.label}</span>
            <strong>
              {selected ? metric.value : '—'} <small>{metric.unit}</small>
            </strong>
          </div>
        ))}
      </div>
      {/* 낭독기에는 연결 상태가 바뀔 때만 알린다. 2초마다 바뀌는 수신 시각은 알림 영역 밖에 둔다 */}
      <p className={styles.connection} data-tone={connection.tone}>
        <span role="status">{connection.state}</span> · {connection.detail}
      </p>
      <PointList points={points} />
      {saveError ? <ErrorBox error={saveError} retry={onFinish} /> : null}
      <Button primary disabled={!selected || saving} onClick={onFinish}>
        {saving ? '위치 저장 중…' : '위치 확정하고 BMS 현황 보기'}
      </Button>
    </aside>
  );
}

/** 승인된 포인트: "읽기 포인트 N개" + 앞 몇 개, 나머지는 접어 둔다. 쓰기 명령은 따로 보인다 */
function PointList({ points }: { points: PointSummary }) {
  const { reads, writes } = points;
  if (!reads.length && !writes.length) return <p className={styles.points}>승인된 연동 포인트</p>;
  const rest = reads.slice(SHOWN_POINTS);
  return (
    <div className={styles.points}>
      <p>
        <b>읽기 포인트 {reads.length}개</b>
        {reads.length > 0 && ` · ${reads.slice(0, SHOWN_POINTS).join(' · ')}`}
      </p>
      {rest.length > 0 && (
        <details>
          <summary>나머지 읽기 포인트 {rest.length}개 보기</summary>
          <p>{rest.join(' · ')}</p>
        </details>
      )}
      {writes.length > 0 && (
        <p>
          <b>쓰기 명령 {writes.length}개</b> · {writes.join(' · ')}
        </p>
      )}
    </div>
  );
}
