// 첫 화면 아래: 선택한 층 모든 설비의 전체 카드. [더 보기] · 설비 요약 · 평면 핀이 여기로 내려온다.

import { useBms } from '../BmsContext';
import styles from '../components/bms.module.css';
import { DeviceCard } from '../components/DeviceCard';
import { TrendPanel } from '../components/TrendPanel';
import { useNow } from '../hooks/useNow';

/** 선택한 층의 전체 설비 카드. 신선도 표시용 1초 시계는 여기서만 돈다. */
export function FloorCards() {
  const { floor, history, sim, nav } = useBms();
  const now = useNow(1_000);
  const selected = floor.selectedFloor;
  if (floor.floorState.status !== 'ready' || !selected) return null;
  const items = floor.floorState.items;
  if (items.length === 0) return null;
  return (
    <section
      id="bms-floor-cards"
      className={styles.floorCards}
      tabIndex={-1}
      aria-labelledby="bms-floor-cards-title"
    >
      <div className={styles.floorCardsHead}>
        <h2 id="bms-floor-cards-title" className={styles.panelTitle}>
          {selected.label} 전체 설비 상세
          <span className={styles.panelSub}>설비 {items.length}대 · 측정값과 추이</span>
        </h2>
        <button type="button" className={styles.buttonGhost} onClick={nav.scrollToTop}>
          ▲ 관제 화면으로
        </button>
      </div>
      <TrendPanel
        title={`${selected.label} 순시 전력`}
        points={history.byFloorKw.get(selected.id) ?? []}
        unit="kW"
      />
      <div className={styles.cards}>
        {items.map((item) => (
          <DeviceCard
            key={item.id}
            device={item}
            history={history.byDevice.get(item.id) ?? []}
            onOpenDetail={() => nav.openDetail(item.id)}
            injectedLabel={sim.injections.get(item.id)?.summary}
            now={now}
          />
        ))}
      </div>
    </section>
  );
}
