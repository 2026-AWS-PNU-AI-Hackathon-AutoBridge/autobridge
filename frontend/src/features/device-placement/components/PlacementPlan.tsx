import { useEffect, useId, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { DevicePlacementDraft } from '@/shared/lib/devicePlacement';
import {
  CENTER,
  MAP_HEIGHT,
  MAP_WIDTH,
  describePosition,
  floorPosition,
  movedBy,
  positionStyle,
} from '../floorMap';
import styles from '../DevicePlacementPage.module.css';

/** 방향키를 여러 번 누르면 멈춘 뒤 이 시간이 지나서 새 위치를 한 번만 알린다 */
const ANNOUNCE_DELAY_MS = 600;

function PowerIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden focusable="false">
      <path d="m13.4 2-7 11h5l-1 9 7.2-12h-5.1l.9-8Z" />
    </svg>
  );
}

/**
 * 설비 위치 도면. 마우스로 누른 곳, 키보드(Enter · Space)면 가운데에 핀을 놓고 방향키로 옮긴다.
 * 핀 위치("가로 48 · 세로 21, 코어 근처")는 도면 버튼의 설명으로 잇고, 방향키로 옮기면 멈춘 뒤 한 번 알린다.
 */
export function PlacementPlan({
  draft,
  onSelect,
}: {
  draft: DevicePlacementDraft;
  onSelect: (x: number, y: number) => void;
}) {
  const [showGuide, setShowGuide] = useState(true);
  const [announced, setAnnounced] = useState('');
  const [pendingAnnounce, setPendingAnnounce] = useState<string | null>(null);
  const positionId = useId();
  const selected = draft.x !== null && draft.y !== null;
  const position = selected ? describePosition(draft.x!, draft.y!) : null;

  // 방향키로 옮기는 동안은 말하지 않고, 멈추면 마지막 위치만 알린다
  useEffect(() => {
    if (pendingAnnounce === null) return;
    const timer = setTimeout(() => setAnnounced(`핀 위치 ${pendingAnnounce}`), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [pendingAnnounce]);

  function place(x: number, y: number) {
    setShowGuide(false);
    onSelect(x, y);
  }

  function selectFromClick(event: MouseEvent<HTMLButtonElement>) {
    // 키보드로 누른 click(Enter · Space)은 좌표가 0이다: 핀이 없으면 가운데에 놓고, 있으면 그대로 둔다
    if (event.detail === 0) {
      if (!selected) {
        place(CENTER.x, CENTER.y);
        setPendingAnnounce(describePosition(CENTER.x, CENTER.y));
      }
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const screenX = ((event.clientX - rect.left) / rect.width) * MAP_WIDTH;
    const screenY = ((event.clientY - rect.top) / rect.height) * MAP_HEIGHT;
    const p = floorPosition(screenX, screenY);
    place(p.x, p.y);
  }

  function movePin(event: KeyboardEvent<HTMLButtonElement>) {
    const next = movedBy(event.key, event.shiftKey, {
      x: draft.x ?? CENTER.x,
      y: draft.y ?? CENTER.y,
    });
    if (!next) return;
    event.preventDefault();
    place(next.x, next.y);
    setPendingAnnounce(describePosition(next.x, next.y));
  }

  return (
    <section className={styles.planCard} aria-labelledby="placement-plan-title">
      <header>
        <div>
          <small>BMS / {draft.floor} / LOCATION</small>
          <h2 id="placement-plan-title">{draft.floor} 설비 위치</h2>
        </div>
        <span>{selected ? '위치 선택됨' : '도면을 눌러 선택'}</span>
      </header>
      {!selected && showGuide && (
        <div className={styles.guide} role="status">
          <b>설비 위치를 선택해 주세요</b>
          <span>{draft.floor} 도면에서 실제 설치 위치를 한 번 눌러 핀을 지정합니다.</span>
          <button
            type="button"
            className={styles.guideClose}
            aria-label="위치 선택 안내 닫기"
            onClick={() => setShowGuide(false)}
          >
            ×
          </button>
        </div>
      )}
      <button
        type="button"
        className={styles.plan}
        onClick={selectFromClick}
        onKeyDown={movePin}
        aria-describedby={position ? positionId : undefined}
      >
        {/* 이름은 숨긴 글로 — 도면의 방 이름(그림 속 글자)이 버튼 이름과 어긋나지 않게 */}
        <span className="sr-only">
          {`${draft.floor} 설비 위치 선택 도면${selected ? ` — ${draft.deviceName} 핀 지정됨` : ''}. 누르면 핀을 놓고, 방향키로 옮깁니다.`}
        </span>
        <FloorMapSvg />
        {selected && (
          <span className={styles.pin} style={positionStyle(draft.x!, draft.y!)}>
            <b aria-hidden>
              <PowerIcon />
            </b>
            <i aria-hidden>● New</i>
            <span aria-hidden />
            <em aria-hidden>{draft.deviceName}</em>
          </span>
        )}
      </button>
      {position && (
        <span id={positionId} className="sr-only">
          핀 위치 {position}
        </span>
      )}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announced}
      </p>
      <p>클릭 · Enter로 선택 · 방향키로 미세 조정 · Shift+방향키로 크게 이동</p>
    </section>
  );
}

/** 층 도면 그림(장식). 방 이름은 그림 속 글자라 낭독하지 않는다 */
function FloorMapSvg() {
  return (
    <svg className={styles.floorMap} viewBox="0 0 760 500" aria-hidden focusable="false">
      <polygon className={styles.ghostFloor} points="88,302 365,142 672,320 395,480" />
      <polygon
        className={styles.slabFront}
        points="82,245 390,423 676,258 676,284 390,449 82,271"
      />
      <polygon className={styles.floorBase} points="82,245 366,81 676,258 390,423" />
      <polygon className={styles.backWall} points="82,245 366,81 366,35 82,199" />
      <polygon className={styles.sideWall} points="366,81 676,258 676,212 366,35" />
      <polyline className={styles.roomLine} points="250,342 535,178 535,340" />
      <polyline className={styles.roomLine} points="366,257 456,205 546,257 456,309 366,257" />
      <line className={styles.roomLine} x1="456" y1="205" x2="456" y2="309" />
      <text x="212" y="205">
        서측 사무 공간
      </text>
      <text x="486" y="158">
        전기실(EPS)
      </text>
      <text x="432" y="258">
        코어
      </text>
      <text x="337" y="354">
        공조실
      </text>
      <text x="566" y="331">
        동측 사무 공간
      </text>
    </svg>
  );
}
