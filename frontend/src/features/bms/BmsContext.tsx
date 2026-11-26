// BMS 화면이 함께 쓰는 상태: 서버 데이터(React Query), 선택한 층 · 설비, 보기 전환, 경보 · 제어 대기열.
// BmsDashboard가 한 번 만들고, 보기(views/)와 패널은 useBms()로 꺼내 쓴다(props를 여러 단계로 내리지 않는다).

import { createContext, useContext, type ReactNode } from 'react';
import { useNotificationFeed } from './api/queries';
import { BUILDING_FLOORS, floorsTopDown } from './building-config';
import { useBmsNavigation, type MainView, type Placement } from './hooks/useBmsNavigation';
import { useBuildingData } from './hooks/useBuildingData';
import { useDeviceDetail } from './hooks/useDeviceDetail';
import { useFloorView } from './hooks/useFloorView';
import { useReadingHistory } from './hooks/useReadingHistory';

/** 위층부터 아래층 순서의 건물 층 */
const FLOORS = floorsTopDown(BUILDING_FLOORS);

type Props = {
  /** 보기는 주소(URL)가 정한다 */
  view: MainView;
  onViewChange: (view: MainView) => void;
  /** 연동 완료 화면에서 넘긴 첫 배치 */
  placement?: Placement;
  /**
   * 설비 링크(/bms?device=…&floor=…)로 열 설비. 설비 목록(C1)에 있으면 그 층을 열고 설비 상세로 간다.
   * 아직 없으면(방금 등록) 그 층만 열고, 목록에 나타나는 다음 갱신 때 상세를 연다.
   */
  linkDevice?: { deviceId: string; floorId: string };
  children: ReactNode;
};

function useBmsState({ view, onViewChange, placement, linkDevice }: Omit<Props, 'children'>) {
  const history = useReadingHistory();
  const data = useBuildingData(history.record);
  const detail = useDeviceDetail(data.devices, history);
  const floor = useFloorView({
    floors: FLOORS,
    devices: data.devices,
    devicesUpdatedAt: data.devicesUpdatedAt,
    live: data.live.autoRefresh && !detail.detailId,
    record: history.record,
  });
  const nav = useBmsNavigation({
    view,
    setView: onViewChange,
    devices: data.devices,
    devicesReady: data.devicesStatus === 'ready',
    requests: data.requests,
    floor,
    detail,
    placement,
    linkDevice,
  });
  const notifications = useNotificationFeed();
  return {
    floors: FLOORS,
    view,
    placement,
    history: history.history,
    notifications,
    ...data,
    floor,
    detail,
    nav,
  };
}

export type BmsState = ReturnType<typeof useBmsState>;

const BmsContext = createContext<BmsState | null>(null);

export function BmsProvider({ children, ...props }: Props) {
  const state = useBmsState(props);
  return <BmsContext.Provider value={state}>{children}</BmsContext.Provider>;
}

/** BMS 화면 상태. BmsProvider 안에서만 쓴다 */
export function useBms(): BmsState {
  const state = useContext(BmsContext);
  if (!state) throw new Error('useBms는 BmsProvider 안에서만 쓸 수 있습니다.');
  return state;
}
