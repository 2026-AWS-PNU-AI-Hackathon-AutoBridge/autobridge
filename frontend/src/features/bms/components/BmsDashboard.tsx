// BMS 대시보드: 상태(BmsProvider)를 한 번 만들고, 관제 상태 줄 · 층 선택 · 본문 보기를 배치한다.
// 데이터와 이동은 BmsContext가, 보기마다의 내용은 views/가 맡는다.

import { useState, type ReactNode } from 'react';
import { BmsProvider, useBms } from '../BmsContext';
import { useFitHeight } from '../hooks/useFitHeight';
import type { MainView, Placement } from '../hooks/useBmsNavigation';
import { ControlView } from '../views/ControlView';
import { FloorCards } from '../views/FloorCards';
import { DevicesError, MonitorAside } from '../views/MonitorAside';
import { MonitorView } from '../views/MonitorView';
import { AgentPanel } from './AgentPanel';
import styles from './bms.module.css';
import { HomeView } from './HomeView';
import { countByStatus } from './status';
import { StatusBar } from './StatusBar';
import { TestPanel } from './TestPanel';

export type { MainView };

export type BmsDashboardProps = {
  /** 보기는 주소(URL)가 정한다 */
  view: MainView;
  onViewChange: (view: MainView) => void;
  /** 홈 요약 옆에 붙일 카드(예: 연동 요청 바로가기) */
  homeExtra?: ReactNode;
  /** 연동 완료 화면에서 넘긴 첫 배치. BMS 데이터는 바꾸지 않고 도면 좌표만 연결한다 */
  placement?: Placement;
  /** 설비 링크(/bms?device=…&floor=…)로 열 설비 */
  linkDevice?: { deviceId: string; floorId: string };
};

export function BmsDashboard({ homeExtra, ...props }: BmsDashboardProps) {
  return (
    <BmsProvider {...props}>
      <Dashboard homeExtra={homeExtra} />
    </BmsProvider>
  );
}

/** 본문 영역 이름(랜드마크 목록에서 듣는 이름) */
function panelLabel(view: MainView, detailOpen: boolean, floorOpen: boolean): string {
  if (view === 'home') return '건물 전체 현황';
  if (view === 'diagnosis' || view === 'audit') return '진단 · 제어';
  if (view === 'test') return '시험 측정';
  if (view === 'records') return '검사 기록';
  if (view === 'agent') return 'Agent 기록';
  return detailOpen ? '설비 상세' : floorOpen ? '선택한 층의 설비' : '건물 개요';
}

function Dashboard({ homeExtra }: { homeExtra?: ReactNode }) {
  const bms = useBms();
  const { view, devices, devicesStatus, detail, floor } = bms;
  /** BMS 현황은 층 선택 | 본문 두 칸이고, 관제판처럼 한 화면(창 높이)에 맞춘다(넓은 화면에서만) */
  const monitor = view === 'monitor';
  const [screenEl, setScreenEl] = useState<HTMLDivElement | null>(null);
  useFitHeight(screenEl, monitor);

  // 화면 낭독기에는 값이 아니라 알려야 할 변화(확인 안 한 경보 · 연결 끊김)만 이곳 한 곳에서 알린다
  const unacked = bms.alarms.filter((a) => !a.acknowledged).length;
  const announce = [
    unacked > 0 ? `확인 안 한 경보 ${unacked}건` : '',
    bms.failures >= 3 ? '서버 연결이 끊겼습니다' : '',
  ]
    .filter(Boolean)
    .join('. ');

  return (
    <div
      className={styles.root}
      data-fit={monitor || undefined}
      data-layout={monitor ? 'full' : 'wide'}
    >
      <p className="sr-only" role="status">
        {announce}
      </p>
      {/* 첫 화면(관제판). 넓은 화면에서 창 높이에 맞추고, 좁은 화면에서는 display: contents로 풀어 둔다 */}
      <div ref={setScreenEl} className={styles.screen}>
        <StatusBar
          live={bms.live}
          counts={devicesStatus === 'ready' ? countByStatus(devices.map((d) => d.status)) : null}
          refreshing={bms.refreshing}
          onToggleAuto={bms.toggleAuto}
          onRefreshNow={devicesStatus === 'ready' ? bms.refreshNow : undefined}
        />
        {monitor && <MonitorAside fill={monitor} />}
        <section
          id="bms-main-panel"
          className={styles.panel}
          aria-label={panelLabel(view, !!detail.device, !!floor.selectedFloor)}
        >
          <MainPanel view={view} homeExtra={homeExtra} />
        </section>
      </div>
      {monitor && !detail.device && <FloorCards />}
    </div>
  );
}

function MainPanel({ view, homeExtra }: { view: MainView; homeExtra?: ReactNode }) {
  const { devices, devicesStatus, floors, requests } = useBms();
  switch (view) {
    case 'home':
      if (devicesStatus === 'ready') return <HomeView extra={homeExtra} />;
      if (devicesStatus === 'error') return <DevicesError />;
      return <p className={styles.message}>설비 목록을 불러오는 중…</p>;
    case 'records':
      return <TestPanel devices={devices} floors={floors} mode="records" />;
    case 'test':
      return <TestPanel devices={devices} floors={floors} mode="measure" requests={requests} />;
    case 'agent':
      return <AgentPanel />;
    case 'diagnosis':
    case 'audit':
      return <ControlView />;
    case 'monitor':
      return <MonitorView fill />;
  }
}
