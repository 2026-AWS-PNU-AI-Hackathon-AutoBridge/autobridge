import type { CSSProperties } from 'react';
import type { ReadingSnapshot } from '../dashboard-types';
import { floorPowerKw } from '../selectors';
import type { DeviceStatus, DeviceSummary, FloorConfig } from '../types';
import bms from './bms.module.css';
import styles from './BuildingIsometric.module.css';
import { COS30, isoPoint, points, toPercent, viewBoxAttr, type Pt, type ViewBox } from './iso';
import { formatPlain } from './MetricValue';
import { STATUS_LABEL, worstStatus } from './status';
import { StatusGlyph } from './StatusGlyph';

// 층을 쌓은 아이소메트릭 건물 모형(SVG). 3D 라이브러리를 쓰지 않는다.
// 층 판은 마우스로 누를 수 있고, 키보드·화면 낭독기는 오른쪽 라벨 버튼으로 같은 동작을 한다.

/** 건물 바닥 가로(x)·세로(y) 길이와 층 높이(SVG 단위) */
const W = 80;
const D = 46;
const FLOOR_H = 28;
/** 8개 층을 넘는 구성에서는 층 높이를 줄여 패널 안에 들어가게 한다 */
const FLOOR_H_DENSE = 17;
const GAP = 2.5;
const SHIFT = 6;
/** 라벨이 시작하는 x 위치 */
const LABEL_X = W * COS30 + SHIFT + 10;

type Props = {
  floors: readonly FloorConfig[];
  devices: readonly DeviceSummary[];
  snapshot: ReadingSnapshot | null;
  selectedFloorId: string | null;
  onSelect: (floorId: string) => void;
};

function box(zBottom: number, zTop: number, x0 = 0, y0 = 0, x1 = W, y1 = D) {
  const top: [Pt, Pt, Pt, Pt] = [
    isoPoint(x0, y0, zTop),
    isoPoint(x1, y0, zTop),
    isoPoint(x1, y1, zTop),
    isoPoint(x0, y1, zTop),
  ];
  const b = isoPoint(x1, y0, zBottom);
  const c = isoPoint(x1, y1, zBottom);
  const d = isoPoint(x0, y1, zBottom);
  return {
    top: points(top),
    right: points([top[1], top[2], c, b]),
    front: points([top[3], top[2], c, d]),
  };
}

/** 옆면 유리창 띠 (오른쪽 면, 앞면) */
function windowBand(zBottom: number, zTop: number) {
  const lo = zBottom + 6;
  const hi = zTop - 6;
  return {
    right: points([
      isoPoint(W, 4, hi),
      isoPoint(W, D - 4, hi),
      isoPoint(W, D - 4, lo),
      isoPoint(W, 4, lo),
    ]),
    front: points([
      isoPoint(4, D, hi),
      isoPoint(W - 4, D, hi),
      isoPoint(W - 4, D, lo),
      isoPoint(4, D, lo),
    ]),
  };
}

/** 오른쪽 면 아래의 상태 띠 */
function statusStrip(zBottom: number) {
  return points([
    isoPoint(W, 0, zBottom + 3),
    isoPoint(W, D, zBottom + 3),
    isoPoint(W, D, zBottom),
    isoPoint(W, 0, zBottom),
  ]);
}

export function BuildingIsometric({ floors, devices, snapshot, selectedFloorId, onSelect }: Props) {
  // 아래층부터 그려야 위층이 아래층 윗면을 덮는다.
  const bottomUp = [...floors].sort((a, b) => a.level - b.level);
  const count = bottomUp.length;
  const floorH = count > 8 ? FLOOR_H_DENSE : FLOOR_H;
  const roofZ = count * floorH;

  const minX = isoPoint(0, D)[0] - 4;
  const maxX = LABEL_X + 64;
  const minY = isoPoint(0, 0, roofZ + 10)[1] - 4;
  const maxY = isoPoint(W, D)[1] + 8;
  const view: ViewBox = { minX, minY, width: maxX - minX, height: maxY - minY };

  const ground = points([
    isoPoint(-6, -6),
    isoPoint(W + 6, -6),
    isoPoint(W + 6, D + 6),
    isoPoint(-6, D + 6),
  ]);
  const roofUnit = box(roofZ, roofZ + 7, 46, 8, 66, 24);

  const rows = bottomUp.map((floor, i) => {
    const zb = i * floorH;
    const zt = zb + floorH - GAP;
    const status: DeviceStatus | null = worstStatus(
      devices.filter((d) => d.floorId === floor.id).map((d) => d.status),
    );
    const kw = snapshot ? floorPowerKw(snapshot.items, floor.id).value : null;
    const selected = floor.id === selectedFloorId;
    const shift = selected ? SHIFT : 0;
    const anchor: Pt = isoPoint(W, D / 2, (zb + zt) / 2);
    const faceAnchor: Pt = [anchor[0] + shift, anchor[1]];
    const labelAnchor: Pt = [LABEL_X, faceAnchor[1]];
    return { floor, zb, zt, status, kw, selected, shift, faceAnchor, labelAnchor };
  });

  return (
    <div className={styles.wrap} data-dense={floorH === FLOOR_H_DENSE}>
      <div className={styles.stage}>
        <svg className={styles.svg} viewBox={viewBoxAttr(view)} aria-hidden focusable="false">
          <polygon className={styles.ground} points={ground} />
          {rows.map((r) => {
            const faces = box(r.zb, r.zt);
            const win = windowBand(r.zb, r.zt);
            return (
              <g
                key={r.floor.id}
                className={`${styles.floor} ${bms.tone}`}
                data-status={r.status ?? 'none'}
                data-selected={r.selected}
                style={{ '--shift': `${r.shift}px` } as CSSProperties}
                onClick={() => onSelect(r.floor.id)}
              >
                <polygon className={styles.faceFront} points={faces.front} />
                <polygon className={styles.faceRight} points={faces.right} />
                <polygon className={styles.window} points={win.front} />
                <polygon className={styles.window} points={win.right} />
                <polygon className={styles.strip} points={statusStrip(r.zb)} />
                <polygon className={styles.faceTop} points={faces.top} />
              </g>
            );
          })}
          <g className={styles.roofUnit}>
            <polygon points={roofUnit.front} />
            <polygon points={roofUnit.right} />
            <polygon points={roofUnit.top} />
          </g>
          {rows.map((r) => (
            <line
              key={r.floor.id}
              className={styles.leader}
              data-selected={r.selected}
              x1={r.faceAnchor[0]}
              y1={r.faceAnchor[1]}
              x2={r.labelAnchor[0] - 2}
              y2={r.labelAnchor[1]}
            />
          ))}
          {rows.map((r) => (
            <circle
              key={r.floor.id}
              className={styles.anchor}
              data-selected={r.selected}
              cx={r.faceAnchor[0]}
              cy={r.faceAnchor[1]}
              r={1.4}
            />
          ))}
        </svg>

        <div className={styles.labels} role="group" aria-label="3D 건물 층 선택">
          {[...rows].reverse().map((r) => {
            const pos = toPercent(r.labelAnchor, view);
            return (
              <button
                key={r.floor.id}
                type="button"
                className={`${styles.label} ${bms.tone}`}
                data-status={r.status ?? 'none'}
                aria-pressed={r.selected}
                style={{ left: `${pos.left}%`, top: `${pos.top}%` }}
                onClick={() => onSelect(r.floor.id)}
              >
                <span className={styles.labelTop}>
                  <span className={styles.labelFloor}>{r.floor.label}</span>
                  <span className={styles.labelKw}>{snapshot ? formatPlain(r.kw, 'kW') : '…'}</span>
                </span>
                <span className={styles.labelStatus}>
                  <StatusGlyph status={r.status} />
                  {r.status ? STATUS_LABEL[r.status] : '설비 없음'}
                </span>
              </button>
            );
          })}
        </div>
      </div>
      <p className={styles.caption}>
        건물 모형은 층 구성을 보여 주는 예시입니다. 층이나 라벨을 누르면 층 상세가 열립니다.
      </p>
    </div>
  );
}
