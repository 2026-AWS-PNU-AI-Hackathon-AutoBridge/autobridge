import {
  Suspense,
  lazy,
  memo,
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from 'react';
import type { ReadingSnapshot } from '../dashboard-types';
import { EQUIPMENT_LABEL, type Equipment } from '../equipment';
import { useStoredChoice } from '../hooks/useStoredChoice';
import type { DeviceSummary, FloorConfig } from '../types';
import styles from './Building3D.module.css';
import { BuildingIsometric } from './BuildingIsometric';
import { EquipmentIcon } from './EquipmentIcon';
import { WebGLErrorBoundary, useWebGLAvailable } from './WebGLGuard';

// BMS 건물 보기: 기본은 3D(React Three Fiber), "2D로 보기"를 누르면 SVG 입체도.
// 3D 코드는 따로 불러와서 첫 화면 용량에 넣지 않는다. WebGL이 없으면 2D를 보여 준다.
// "크게 보기"는 BMS 화면 안의 겹침 창이다(공통 레이아웃은 바꾸지 않는다). 창이 열리면 작은 3D는 내려서 WebGL 장면을 하나만 둔다.

const Building3DLazy = lazy(() => import('./Building3D'));

/** 요소가 화면(뷰포트)에 한 번이라도 들어왔는지. IntersectionObserver가 없으면 바로 true */
function useSeen<T extends Element>(): [RefObject<T | null>, boolean] {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (seen || !el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setSeen(true);
    });
    io.observe(el);
    return () => io.disconnect();
  }, [seen]);
  return [ref, seen];
}

function Building3D(props: ComponentProps<typeof Building3DLazy>) {
  // 3D 묶음(three.js)은 크다 — 건물 그림 자리가 화면에 들어올 때 불러온다
  const [ref, seen] = useSeen<HTMLDivElement>();
  const loading = (
    <div ref={ref} className={styles.wrap}>
      <p className={styles.loading}>3D 건물을 불러오는 중…</p>
    </div>
  );
  if (!seen) return loading;
  return (
    <Suspense fallback={loading}>
      <Building3DLazy {...props} />
    </Suspense>
  );
}

const MODES = ['3d', '2d'] as const;
type Mode = (typeof MODES)[number];

const LEGEND_EQ: Equipment[] = ['electric', 'pump', 'battery', 'generator'];

type Props = {
  floors: readonly FloorConfig[];
  devices: readonly DeviceSummary[];
  snapshot: ReadingSnapshot | null;
  selectedFloorId: string | null;
  selectedDeviceId: string | null;
  onSelectFloor: (floorId: string) => void;
  onSelectDevice: (deviceId: string) => void;
  /** 홈 화면용: 3D 건물을 화면 높이에 맞춰 크게 그린다. 모형·아이콘·동작은 같다. */
  hero?: boolean;
  /** BMS 현황 관제 화면: 3D가 받은 높이를 다 채운다(넓은 화면에서만, CSS가 적용) */
  fill?: boolean;
};

/** 1초 층 조회로 대시보드가 다시 그려져도 props가 같으면 3D를 다시 그리지 않는다 */
export const BuildingView = memo(function BuildingView({
  floors,
  devices,
  snapshot,
  selectedFloorId,
  selectedDeviceId,
  onSelectFloor,
  onSelectDevice,
  hero = false,
  fill = false,
}: Props) {
  const [mode, setMode] = useStoredChoice<Mode>('bms.buildingView', MODES, '3d');
  const [large, setLarge] = useState(false);
  const webgl = useWebGLAvailable();
  const [failed, setFailed] = useState(false);
  const use3d = mode === '3d' && webgl && !failed;
  const closeRef = useRef<HTMLButtonElement>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const close = useCallback(() => {
    setLarge(false);
    openRef.current?.focus();
  }, []);

  useDialogKeys(dialogRef, closeRef, large, close);

  const flat = (
    <BuildingIsometric
      floors={floors}
      devices={devices}
      snapshot={snapshot}
      selectedFloorId={selectedFloorId}
      onSelect={onSelectFloor}
    />
  );
  const noWebgl = mode === '3d' && !use3d && (
    <p className={styles.notice} role="status">
      이 브라우저에서 3D(WebGL)를 쓸 수 없어 2D로 보여 줍니다.
    </p>
  );
  const guard = (node: ReactNode) => (
    <WebGLErrorBoundary
      fallback={flat}
      onError={() => {
        setLarge(false);
        setFailed(true);
      }}
    >
      {node}
    </WebGLErrorBoundary>
  );

  return (
    <div className={fill ? styles.fillRoot : undefined}>
      <div className={styles.viewSwitch} role="group" aria-label="건물 보기 방식">
        <button type="button" aria-pressed={mode === '3d'} onClick={() => setMode('3d')}>
          3D
        </button>
        <button type="button" aria-pressed={mode === '2d'} onClick={() => setMode('2d')}>
          2D로 보기
        </button>
        {use3d && (
          <button
            ref={openRef}
            type="button"
            className={styles.expand}
            onClick={() => setLarge(true)}
            aria-haspopup="dialog"
          >
            크게 보기
          </button>
        )}
      </div>
      {noWebgl}
      {use3d ? (
        <>
          {!large &&
            guard(
              hero ? (
                <div className={styles.heroStage}>
                  <Building3D
                    floors={floors}
                    devices={devices}
                    selectedFloorId={selectedFloorId}
                    selectedDeviceId={selectedDeviceId}
                    onSelectFloor={onSelectFloor}
                    onSelectDevice={onSelectDevice}
                    large
                  />
                </div>
              ) : (
                <Building3D
                  floors={floors}
                  devices={devices}
                  selectedFloorId={selectedFloorId}
                  selectedDeviceId={selectedDeviceId}
                  onSelectFloor={onSelectFloor}
                  onSelectDevice={onSelectDevice}
                />
              ),
            )}
          {large && <div className={styles.placeholder}>크게 보기 창에서 보고 있습니다.</div>}
          <BuildingLegend />
        </>
      ) : (
        flat
      )}

      {large && use3d && (
        // 바깥(배경)을 누르면 닫는다. 키보드는 Esc와 닫기 버튼으로 닫는다
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-noninteractive-element-interactions
        <div
          ref={dialogRef}
          className={styles.overlay}
          role="dialog"
          aria-modal="true"
          aria-label="3D 건물 크게 보기"
          onClick={(e) => e.target === e.currentTarget && close()}
        >
          <div className={styles.dialog}>
            <div className={styles.dialogHead}>
              <strong>3D 건물 크게 보기</strong>
              <span className={styles.dialogHint}>
                층을 누르면 오른쪽 패널이 바뀌고, 설비를 누르면 창이 닫히며 상세로 이동합니다.
              </span>
              <button ref={closeRef} type="button" className={styles.close} onClick={close}>
                닫기 (Esc)
              </button>
            </div>
            <div className={styles.dialogBody}>
              {guard(
                <Building3D
                  floors={floors}
                  devices={devices}
                  selectedFloorId={selectedFloorId}
                  selectedDeviceId={selectedDeviceId}
                  onSelectFloor={onSelectFloor}
                  onSelectDevice={(id) => {
                    setLarge(false);
                    onSelectDevice(id);
                  }}
                  large
                />,
              )}
            </div>
            <BuildingLegend />
          </div>
        </div>
      )}
    </div>
  );
});

/** 크게 보기 창: 열리면 닫기 버튼에 포커스, Esc로 닫고, Tab은 창 안에서만 돈다 */
function useDialogKeys(
  dialogRef: RefObject<HTMLDivElement | null>,
  closeRef: RefObject<HTMLButtonElement | null>,
  open: boolean,
  close: () => void,
) {
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        return;
      }
      // 모달 안에서만 Tab이 돌게 (마지막 → 처음, 처음 → 마지막)
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const items = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (!items.length) return;
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const inside = dialogRef.current.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (document.activeElement === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dialogRef, closeRef, open, close]);
}

/** 설비 종류와 상태 표시 */
function BuildingLegend() {
  return (
    <div className={styles.legend} role="group" aria-label="설비 종류와 상태 표시">
      {LEGEND_EQ.map((eq) => (
        <span key={eq} className={styles.legendItem}>
          <span className={styles.eqDot} data-eq={eq}>
            <EquipmentIcon equipment={eq} size={12} />
          </span>
          {EQUIPMENT_LABEL[eq]}
        </span>
      ))}
      <span className={styles.legendItem}>
        <span className={styles.badgeWarn} aria-hidden>
          !
        </span>
        경보
      </span>
      <span className={styles.legendItem}>
        <span className={styles.badgeFault} aria-hidden>
          !
        </span>
        값 이상
      </span>
      <span className={styles.legendItem}>
        <span className={styles.badgeOff} aria-hidden />
        통신 끊김
      </span>
    </div>
  );
}
