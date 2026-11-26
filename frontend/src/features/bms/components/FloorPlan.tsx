import type { CSSProperties } from 'react';
import { EQUIPMENT_LABEL, equipmentOf, type Equipment } from '../equipment';
import { placeDevices, savedSpot, type PlanSpot } from '../floor-layouts';
import type { DeviceWithReading, FloorConfig, FloorLayout } from '../types';
import { EquipmentIcon } from './EquipmentIcon';
import styles from './bms.module.css';
import { formatPlain } from './MetricValue';
import { STATUS_LABEL } from './status';
import { StatusGlyph } from './StatusGlyph';
import {
  COS30,
  SIN30,
  isoPoint,
  points,
  toPercent,
  viewBoxAttr,
  type Pt,
  type ViewBox,
} from './iso';

// CSS/SVG 입체(아이소메트릭) 층 그림. 3D 라이브러리 없이 좌표를 직접 투영한다.
// 평면은 SVG로 그리고, 방 이름과 설비 핀은 글자가 작아지지 않도록 HTML로 겹친다.

/** 평면 비율: 가로 100 기준 세로 길이 */
const DEPTH = 62;
const SLAB = 5;
const GHOST_GAP = 10;
/** 뒤쪽 두 면에 세우는 반투명 벽 높이 (잘라 낸 모형처럼 보이게) */
const WALL = 9;

const MIN_X = -DEPTH * COS30 - 6;
const MAX_X = 100 * COS30 + 6;
const MIN_Y = -WALL - 6;
const MAX_Y = (100 + DEPTH) * SIN30 + SLAB + GHOST_GAP + SLAB + 4;
const BOX: ViewBox = { minX: MIN_X, minY: MIN_Y, width: MAX_X - MIN_X, height: MAX_Y - MIN_Y };

/** 평면 좌표(0~100) → SVG 좌표. dropY만큼 아래로 내린다. */
function project(x: number, y: number, dropY = 0): Pt {
  return isoPoint(x, (y / 100) * DEPTH, -dropY);
}

function slabFaces(dropY: number) {
  const top: [Pt, Pt, Pt, Pt] = [
    project(0, 0, dropY),
    project(100, 0, dropY),
    project(100, 100, dropY),
    project(0, 100, dropY),
  ];
  const down = (p: Pt): Pt => [p[0], p[1] + SLAB];
  const [, b, c, d] = top;
  return {
    top: points(top),
    right: points([b, c, down(c), down(b)]),
    front: points([d, c, down(c), down(d)]),
  };
}

function backWalls() {
  const up = (p: Pt): Pt => [p[0], p[1] - WALL];
  const a = project(0, 0);
  const b = project(100, 0);
  const d = project(0, 100);
  return {
    right: points([a, b, up(b), up(a)]),
    left: points([d, a, up(a), up(d)]),
  };
}

function valueSummary(device: DeviceWithReading): string {
  const r = device.reading;
  if (!r || r.measuredAt === null) return '수신 대기';
  return formatPlain(r.powerKw, 'kW');
}

type Props = {
  floor: FloorConfig;
  layout: FloorLayout | undefined;
  items: readonly DeviceWithReading[];
  /** 핀을 눌렀을 때(앵커 이동과 함께) 호출. 요약 줄을 펼치는 데 쓴다. */
  onPickDevice?: (deviceId: string) => void;
  newPlacement?: {
    deviceId: string;
    floorId: string;
    x: number;
    y: number;
    /** 설비 목록(C1)에 아직 없을 때 "등록 중" 자리 표시에 쓴다 */
    deviceName?: string;
  };
  /**
   * 설비 위치를 따로 줄 때. 없으면 설비 목록(C1)의 저장된 위치(location, savedSpot)를 쓴다.
   * 둘 다 없으면 그 층의 빈 자리에 자동으로 놓는다.
   */
  locate?: (deviceId: string) => PlanSpot | null | undefined;
};

export function FloorPlan({ floor, layout, items, onPickDevice, newPlacement, locate }: Props) {
  if (!layout) {
    return <p className={styles.message}>{floor.label} 평면 배치 정보가 없습니다.</p>;
  }

  const ghost = slabFaces(SLAB + GHOST_GAP);
  const slab = slabFaces(0);
  const walls = backWalls();
  const fresh = newPlacement?.floorId === floor.id ? newPlacement : undefined;
  const spots = placeDevices(
    layout,
    items.map((d) => d.id),
    (id) =>
      fresh?.deviceId === id
        ? { x: fresh.x, y: fresh.y }
        : (locate?.(id) ??
          savedSpot(
            items.find((d) => d.id === id),
            floor.id,
          )),
  );
  const positionOf = (deviceId: string) => spots.get(deviceId);
  const placed = items.filter((d) => positionOf(d.id));
  const unplaced = items.filter((d) => !positionOf(d.id));
  // 방금 연동한 설비가 설비 목록(C1)에 아직 없으면 값을 지어내지 않고 "등록 중" 자리만 표시한다
  const registering = fresh && !items.some((d) => d.id === fresh.deviceId) ? fresh : null;
  const riser = layout.riser ?? null;
  const riserPt = riser ? project(riser.x, riser.y) : null;
  const riserDown = riser ? project(riser.x, riser.y, SLAB + GHOST_GAP) : null;

  return (
    <figure className={styles.plan} aria-labelledby={`plan-caption-${floor.id}`}>
      <div
        className={styles.planStage}
        key={floor.id}
        style={{ '--plan-ratio': BOX.width / BOX.height } as CSSProperties}
      >
        <svg className={styles.planSvg} viewBox={viewBoxAttr(BOX)} aria-hidden focusable="false">
          {/* 아래층 윤곽 */}
          <g className={styles.ghostSlab}>
            <polygon points={ghost.top} />
            <polygon points={ghost.right} />
            <polygon points={ghost.front} />
          </g>
          {/* 선택 층 바닥판 */}
          <polygon className={styles.slabRight} points={slab.right} />
          <polygon className={styles.slabFront} points={slab.front} />
          <polygon className={styles.wallLeft} points={walls.left} />
          <polygon className={styles.wallRight} points={walls.right} />
          <polygon className={styles.slabTop} points={slab.top} />
          {layout.rooms.map((room) => (
            <polygon
              key={room.name}
              className={room.kind === 'core' ? styles.roomCore : styles.room}
              points={points([
                project(room.x, room.y),
                project(room.x + room.w, room.y),
                project(room.x + room.w, room.y + room.h),
                project(room.x, room.y + room.h),
              ])}
            />
          ))}
          {/* 위아래 층으로 이어지는 수직 간선(전기 샤프트) */}
          {riserPt && riserDown && (
            <g className={styles.riser}>
              <line
                className={styles.riserBelow}
                x1={riserPt[0]}
                y1={riserPt[1] + SLAB}
                x2={riserDown[0]}
                y2={riserDown[1]}
              />
              <line x1={riserPt[0]} y1={riserPt[1]} x2={riserPt[0]} y2={riserPt[1] - WALL - 4} />
            </g>
          )}
          {riserPt && (
            <rect
              className={styles.riserBox}
              x={riserPt[0] - 1.6}
              y={riserPt[1] - 1.6}
              width={3.2}
              height={3.2}
              rx={0.5}
            />
          )}
          {/* 핀이 꽂히는 바닥 점 */}
          {placed.map((d) => {
            const position = positionOf(d.id)!;
            const [px, py] = project(position.x, position.y);
            return (
              <ellipse key={d.id} className={styles.pinFoot} cx={px} cy={py} rx={2.6} ry={1.5} />
            );
          })}
          {registering && (
            <ellipse
              className={styles.pinFoot}
              cx={project(registering.x, registering.y)[0]}
              cy={project(registering.x, registering.y)[1]}
              rx={2.6}
              ry={1.5}
            />
          )}
        </svg>

        <div className={styles.planOverlay}>
          {layout.rooms.map((room) => {
            const anchor = room.labelPosition ?? { x: room.x + room.w / 2, y: room.y + room.h / 2 };
            const pos = toPercent(project(anchor.x, anchor.y), BOX);
            return (
              <span
                key={room.name}
                aria-hidden
                className={room.kind === 'core' ? styles.roomLabelCore : styles.roomLabel}
                style={{ left: `${pos.left}%`, top: `${pos.top}%` }}
              >
                {room.name}
              </span>
            );
          })}

          {placed.map((d) => {
            const position = positionOf(d.id)!;
            const pos = toPercent(project(position.x, position.y), BOX);
            const value = valueSummary(d);
            const align = pos.left < 28 ? 'start' : pos.left > 72 ? 'end' : 'center';
            const eq = equipmentOf(d);
            return (
              <a
                key={d.id}
                href={`#device-${d.id}`}
                onClick={() => onPickDevice?.(d.id)}
                className={`${styles.pin} ${styles.tone}`}
                data-status={d.status}
                data-kind={d.kind}
                data-eq={eq}
                data-placement-x={Math.round(position.x)}
                data-placement-y={Math.round(position.y)}
                style={{ left: `${pos.left}%`, top: `${pos.top}%` } as CSSProperties}
                aria-label={`${d.name}, ${EQUIPMENT_LABEL[eq]}, ${STATUS_LABEL[d.status]}, ${value}. 설비 카드로 이동`}
              >
                <span className={styles.pinHead} aria-hidden>
                  <EquipmentIcon equipment={eq} className={styles.kindIcon} />
                </span>
                {newPlacement?.deviceId === d.id && (
                  <span className={styles.newBadge} aria-hidden>
                    New
                  </span>
                )}
                <span className={styles.pinTag} aria-hidden>
                  <StatusGlyph status={d.status} />
                  {STATUS_LABEL[d.status]}
                </span>
                <span className={styles.pinTip} data-align={align} aria-hidden>
                  <span className={styles.pinTipName}>{d.name}</span>
                  <span className={styles.pinTipValue}>{value}</span>
                  <span className={styles.pinTipMeta}>
                    {EQUIPMENT_LABEL[eq]}, {STATUS_LABEL[d.status]}
                  </span>
                </span>
              </a>
            );
          })}
          {registering && <RegisteringPin spot={registering} />}
        </div>
      </div>

      <figcaption id={`plan-caption-${floor.id}`} className={styles.planCaption}>
        <span>{floor.label} 평면 배치 예시. 핀을 누르면 해당 설비 카드로 이동합니다.</span>
        <span className={styles.planLegend}>
          {floorEquipment(items).map((eq) => (
            <span key={eq} className={styles.planEq} data-eq={eq}>
              <EquipmentIcon equipment={eq} className={styles.kindIcon} /> {EQUIPMENT_LABEL[eq]}
            </span>
          ))}
        </span>
        {unplaced.length > 0 && (
          <span>배치 정보가 없는 설비: {unplaced.map((d) => d.name).join(', ')}</span>
        )}
      </figcaption>
    </figure>
  );
}

/** 설비 목록(C1)에 아직 나타나지 않은 새 설비: 상태 · 값 없이 "등록 중" 자리만 */
function RegisteringPin({
  spot,
}: {
  spot: { deviceId: string; x: number; y: number; deviceName?: string };
}) {
  const pos = toPercent(project(spot.x, spot.y), BOX);
  const align = pos.left < 28 ? 'start' : pos.left > 72 ? 'end' : 'center';
  const name = spot.deviceName ?? spot.deviceId;
  return (
    <span
      className={`${styles.pin} ${styles.tone}`}
      data-status="offline"
      data-kind="power-meter"
      data-eq="electric"
      data-registering="true"
      data-placement-x={Math.round(spot.x)}
      data-placement-y={Math.round(spot.y)}
      style={{ left: `${pos.left}%`, top: `${pos.top}%` } as CSSProperties}
      role="img"
      aria-label={`${name}, 등록 중. 설비 목록에 나타나면 측정값을 표시합니다`}
    >
      <span className={styles.pinHead} aria-hidden>
        <EquipmentIcon equipment="electric" className={styles.kindIcon} />
      </span>
      <span className={styles.newBadge} aria-hidden>
        New
      </span>
      <span className={styles.pinTag} aria-hidden>
        등록 중
      </span>
      <span className={styles.pinTip} data-align={align} aria-hidden>
        <span className={styles.pinTipName}>{name}</span>
        <span className={styles.pinTipValue}>수신 대기</span>
        <span className={styles.pinTipMeta}>설비 목록에 나타나면 값을 표시합니다</span>
      </span>
    </span>
  );
}

/** 이 층에 있는 설비 종류 (범례용, 순서 고정) */
function floorEquipment(items: readonly DeviceWithReading[]): Equipment[] {
  const order: Equipment[] = ['electric', 'pump', 'battery', 'generator'];
  const present = new Set(items.map((d) => equipmentOf(d)));
  return order.filter((eq) => present.has(eq));
}
