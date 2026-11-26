import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { QueueTab } from '../components/ControlQueue';
import type { ControlRequest } from '../control/control-types';
import { focusStep, type FocusWant } from '../focus-device';
import type { DeviceSummary } from '../types';
import { flashCard, type useFloorView } from './useFloorView';
import type { useDeviceDetail } from './useDeviceDetail';

/** 가운데 패널 보기. audit(감사 기록)은 진단 · 제어 화면의 한 탭으로 연다 */
export type MainView = 'home' | 'monitor' | 'diagnosis' | 'test' | 'agent' | 'audit' | 'records';

/** 진단 · 제어 화면의 탭 */
export type ControlTab = 'queue' | 'diagnosis' | 'history' | 'simulation';

/** 연동 완료 화면에서 넘긴 첫 배치(도면 좌표만 잇고 BMS 데이터는 바꾸지 않는다) */
export type Placement = {
  deviceId: string;
  floorId: string;
  x: number;
  y: number;
  deviceName: string;
  pointLabels: string[];
};

function smooth(): ScrollBehavior {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
}

/** 본문 패널 위로 올라가 패널 제목에 포커스를 준다(새 보기가 그려진 다음) */
function scrollPanelTop() {
  setTimeout(() => {
    const panel = document.getElementById('bms-main-panel');
    if (!panel) return;
    if (panel.getBoundingClientRect().top < 0)
      panel.scrollIntoView({ block: 'start', behavior: smooth() });
    panel.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, 0);
}

type Args = {
  view: MainView;
  setView: (view: MainView) => void;
  devices: readonly DeviceSummary[];
  devicesReady: boolean;
  requests: readonly ControlRequest[];
  floor: ReturnType<typeof useFloorView>;
  detail: ReturnType<typeof useDeviceDetail>;
  placement?: Placement;
  linkDevice?: { deviceId: string; floorId: string };
};

/**
 * BMS 화면 사이의 이동: 층 열기 · 설비 상세 · 보기 전환 · 승인 대기열로 가기 · 설비 링크 · 첫 배치.
 * 3D 건물처럼 메모한 자식에는 늘 같은 함수(openFloor · pickDevice)를 넘기고, 안에서 최신 상태를 쓴다.
 */
export function useBmsNavigation(args: Args) {
  const { view, setView, devices, devicesReady, floor, detail } = args;
  const [controlView, setControlView] = useState<ControlTab>('queue');
  const [queueTab, setQueueTab] = useState<QueueTab>('pending');
  const [highlightId, setHighlightId] = useState<string | null>(null);
  /** 보기를 바꾼 뒤 이동할 요소 id (예: 홈에서 "대기열" → 진단 · 제어의 승인 대기열) */
  const pendingScroll = useRef<string | null>(null);

  const openFloor = (floorId: string) => {
    detail.close();
    setView('monitor');
    floor.selectFloor(floorId);
  };
  const openDetail = (deviceId: string) => {
    setView('monitor');
    detail.open(deviceId);
    scrollPanelTop();
  };
  /** 3D 설비 점을 누르면 그 층을 열고 설비 상세로 간다 */
  const selectDeviceFrom3d = (deviceId: string) => {
    const d = devices.find((x) => x.id === deviceId);
    if (!d) return;
    if (d.floorId !== floor.selectedFloorId) floor.selectFloor(d.floorId);
    openDetail(deviceId);
  };

  const latest = useRef({ openFloor, selectDeviceFrom3d, openDetail });
  useLayoutEffect(() => {
    latest.current = { openFloor, selectDeviceFrom3d, openDetail };
  });
  const stableOpenFloor = useCallback((id: string) => latest.current.openFloor(id), []);
  const pickDevice = useCallback((id: string) => latest.current.selectDeviceFrom3d(id), []);

  // 연동 완료 화면에서 넘어온 첫 배치는 한 번만 연다. 이후 층 이동은 사용자가 한다
  const pendingPlacement = useRef(args.placement);
  useLayoutEffect(() => {
    if (args.placement) pendingPlacement.current = args.placement;
  }, [args.placement]);
  useEffect(() => {
    const next = pendingPlacement.current;
    if (!devicesReady || !next?.floorId) return;
    pendingPlacement.current = undefined;
    latest.current.openFloor(next.floorId);
  }, [devicesReady, args.placement]);

  // 설비 링크(/bms?device=…&floor=…)가 바뀌면 그 설비를 다시 연다. 아직 목록에 없으면 그 층만 먼저 연다
  const linkDeviceId = args.linkDevice?.deviceId;
  const linkFloorId = args.linkDevice?.floorId;
  const pendingDetail = useRef<FocusWant | null>(null);
  useEffect(() => {
    pendingDetail.current =
      linkDeviceId !== undefined
        ? { deviceId: linkDeviceId, floorId: linkFloorId ?? '', floorOpened: false }
        : null;
  }, [linkDeviceId, linkFloorId]);
  useEffect(() => {
    const want = pendingDetail.current;
    if (!want || !devicesReady) return;
    const step = focusStep(devices, want);
    if (step.kind === 'detail') {
      pendingDetail.current = null;
      latest.current.selectDeviceFrom3d(step.deviceId);
    } else if (step.kind === 'floor') {
      want.floorOpened = true;
      latest.current.openFloor(step.floorId);
    }
  }, [devices, devicesReady, linkDeviceId, linkFloorId]);

  // 보기를 바꾼 뒤 예약해 둔 위치로 이동한다(새 보기가 그려진 다음)
  useEffect(() => {
    const id = pendingScroll.current;
    const el = id ? document.getElementById(id) : null;
    if (!el) return;
    pendingScroll.current = null;
    el.scrollIntoView({ block: 'start' });
  }, [view, devicesReady]);

  function changeView(next: MainView) {
    // 감사 기록은 진단 · 제어 화면의 탭이다
    if (next === 'audit') {
      setControlView('history');
      pendingScroll.current = 'bms-audit';
      setView('diagnosis');
      return;
    }
    setView(next);
    if (next !== 'monitor') scrollPanelTop();
  }

  /** "대기열에서 보기": 그 요청이 있는 탭을 열고 대기열로 이동한다 */
  function showInQueue(requestId: string) {
    setControlView('queue');
    const req = args.requests.find((r) => r.id === requestId);
    setQueueTab(req && req.status !== 'pending' ? 'history' : 'pending');
    setHighlightId(requestId);
    // 승인 대기열이 없는 화면(홈 등)이면 진단 · 제어로 옮긴 뒤 이동한다
    if (view !== 'monitor') {
      pendingScroll.current = 'bms-control-queue';
      setView('diagnosis');
      return;
    }
    setTimeout(
      () => document.getElementById('bms-control-queue')?.scrollIntoView({ block: 'start' }),
      0,
    );
  }

  return {
    controlView,
    setControlView,
    queueTab,
    setQueueTab,
    highlightId,
    changeView,
    showInQueue,
    openFloor: stableOpenFloor,
    pickDevice,
    openDetail,
    /** 건물 개요로 돌아간다 */
    showOverview: () => {
      detail.close();
      setView('monitor');
      floor.selectFloor(null);
    },
    /** 상세를 닫고 그 설비 카드로 돌아간다 */
    closeDetail: () => {
      const id = detail.detailId;
      detail.close();
      setTimeout(() => {
        const el = id ? document.getElementById(`device-${id}`) : null;
        el?.scrollIntoView({ block: 'center' });
        el?.focus({ preventScroll: true });
      }, 0);
    },
    /** 경보 [보기]: 그 층을 열고 값이 준비되면 그 설비 카드로 간다 */
    focusDevice: (floorId: string, deviceId: string) => {
      openFloor(floorId);
      floor.focusOnReady(deviceId);
    },
    /** 전체 설비 상세에서 그 설비 카드로 내려가 잠깐 강조한다 */
    scrollToCard: (deviceId: string) => void flashCard(deviceId),
    /** 첫 화면 아래 '전체 설비 상세'로 내려간다 */
    scrollToFloorCards: () => {
      const el = document.getElementById('bms-floor-cards');
      el?.scrollIntoView({ block: 'start', behavior: smooth() });
      el?.focus({ preventScroll: true });
    },
    /** 첫 화면은 페이지 맨 위에서 창에 딱 맞으므로 맨 위로 올라간다 */
    scrollToTop: () => window.scrollTo({ top: 0, behavior: smooth() }),
  };
}
