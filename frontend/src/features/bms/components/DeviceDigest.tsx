import type { DeviceWithReading } from '../types';
import styles from './bms.module.css';
import { KindIcon, Value } from './MetricValue';
import { STATUS_LABEL } from './status';
import { StatusGlyph } from './StatusGlyph';

// 관제 화면(첫 화면) 아래쪽의 설비 요약. 한 줄에 핵심값(전압 · 전류 · 누적 전력량)만 보이고,
// 처음 PREVIEW_COUNT대만 보인다.
// 설비를 누르거나 [더 보기]를 누르면 화면 아래 '전체 설비 상세'(모든 설비의 전체 카드)로 내려간다.

const PREVIEW_COUNT = 3;

type Props = {
  items: readonly DeviceWithReading[];
  /** 그 설비의 전체 카드로 이동 */
  onPick: (deviceId: string) => void;
  /** 전체 설비 상세로 이동 */
  onMore: () => void;
};

function KeyValues({ device }: { device: DeviceWithReading }) {
  const r = device.reading;
  const m = r?.kind === 'power-meter' ? r : null;
  return (
    <dl className={styles.digestValues}>
      <div>
        <dt>전압</dt>
        <dd>
          <Value value={m?.voltageV} unit="V" />
        </dd>
      </div>
      <div>
        <dt>전류</dt>
        <dd>
          <Value value={m?.currentA} unit="A" />
        </dd>
      </div>
      <div>
        <dt>누적</dt>
        <dd>
          <Value value={m && m.energyKwh !== null ? Math.round(m.energyKwh) : null} unit="kWh" />
        </dd>
      </div>
    </dl>
  );
}

export function DeviceDigest({ items, onPick, onMore }: Props) {
  const preview = items.slice(0, PREVIEW_COUNT);
  const rest = items.length - preview.length;
  return (
    <section className={styles.digest} aria-labelledby="bms-digest-title">
      <div className={styles.digestTop}>
        <h3 id="bms-digest-title" className={styles.totalsTitle}>
          설비 {items.length}대
        </h3>
        <button type="button" className={styles.digestMore} onClick={onMore}>
          {rest > 0 ? `더 보기 · ${rest}대 더, 전체 상세 ▾` : '더 보기 · 전체 상세 ▾'}
        </button>
      </div>
      <ul className={styles.digestList}>
        {preview.map((d) => (
          <li key={d.id} className={`${styles.digestItem} ${styles.tone}`} data-status={d.status}>
            <button
              type="button"
              className={styles.digestRow}
              onClick={() => onPick(d.id)}
              title="아래 전체 설비 상세에서 보기"
            >
              <span className={styles.digestHead}>
                <span className={styles.digestName}>
                  <KindIcon kind={d.kind} />
                  {d.name}
                </span>
                <span className={styles.chip}>
                  <StatusGlyph status={d.status} />
                  {STATUS_LABEL[d.status]}
                </span>
              </span>
              <KeyValues device={d} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
