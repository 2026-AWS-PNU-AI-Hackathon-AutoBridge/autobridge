import type { HistoryPoint } from '../dashboard-types';
import { Value, timeFormat } from './MetricValue';
import { Sparkline } from './Sparkline';
import styles from './TrendPanel.module.css';

type Props = {
  title: string;
  points: readonly HistoryPoint[];
  unit: string;
  /** 칸(격자 행) 높이에 맞춰 그래프를 늘린다. 건물 개요에서 층별 전력 목록과 높이를 맞출 때 쓴다. */
  fill?: boolean;
};

/** 큰 추이 그래프. 이 화면을 연 뒤 받은 값만 그린다. */
export function TrendPanel({ title, points, unit, fill = false }: Props) {
  const values = points.map((p) => p.v).filter((v): v is number => v !== null);
  const current = values.length ? values[values.length - 1] : null;
  const min = values.length ? Math.min(...values) : null;
  const max = values.length ? Math.max(...values) : null;
  const since = points[0] ? timeFormat.format(new Date(points[0].t)) : null;

  return (
    <section className={styles.panel} data-fill={fill || undefined} aria-label={`${title} 추이`}>
      <div className={styles.head}>
        <h3 className={styles.title}>{title} 추이</h3>
        <dl className={styles.stats}>
          <div>
            <dt>현재</dt>
            <dd className={styles.now}>
              <Value value={current} unit={unit} />
            </dd>
          </div>
          <div>
            <dt>최저</dt>
            <dd>
              <Value value={min} unit={unit} />
            </dd>
          </div>
          <div>
            <dt>최고</dt>
            <dd>
              <Value value={max} unit={unit} />
            </dd>
          </div>
        </dl>
      </div>
      <div className={styles.chart}>
        <Sparkline points={points} label={title} unit={unit} height={110} showRange fill={fill} />
      </div>
      <p className={styles.caption}>
        이 화면을 연 뒤 수집한 값입니다{since ? ` (${since}부터, 최대 10분)` : ''}. 과거 이력은 아직
        연결되지 않았습니다.
      </p>
    </section>
  );
}
