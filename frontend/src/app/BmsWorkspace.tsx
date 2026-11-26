import { Suspense, useCallback, useMemo } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router';
import { BmsDashboard, type MainView } from '@/features/bms';
import { readBmsPlacement } from '@/shared/lib/devicePlacement';
import { Loading } from '@/shared/ui';
import IntegrationRequestCard from './home/IntegrationRequestCard';

/**
 * 건물 운영 화면 묶음(/, /bms, /control, /tests, /agent, /records).
 * 하나의 레이아웃 라우트에서 BmsDashboard를 계속 띄워 두고 주소에 맞춰 보기만 바꾼다.
 * 그래서 메뉴를 옮겨도 경보 · 추이 · 시연 주입 · 제어 대기열 상태가 유지된다.
 */
const PATH_OF: Record<MainView, string> = {
  home: '/',
  monitor: '/bms',
  diagnosis: '/control',
  audit: '/control',
  test: '/tests',
  agent: '/agent',
  records: '/records',
};

const TITLE: Record<Exclude<MainView, 'audit'>, { title: string; sub: string }> = {
  home: { title: '운영 대시보드', sub: '건물 전체 BMS 현황과 설비 연동 요청' },
  monitor: { title: 'BMS 현황', sub: '층별 설비와 실시간 측정' },
  diagnosis: { title: '진단 · 제어', sub: '설비 진단, 제어 제안 승인 대기열, 감사 기록' },
  test: { title: '시험 측정', sub: '가상 미터 연결 점검과 시험 측정' },
  agent: { title: 'Agent 기록', sub: 'AI Agent 연결 작업 기록' },
  records: { title: '검사 기록', sub: '시험·검사 결과 기록' },
};

function viewOf(pathname: string): MainView {
  if (pathname.startsWith('/bms')) return 'monitor';
  if (pathname.startsWith('/control')) return 'diagnosis';
  if (pathname.startsWith('/tests')) return 'test';
  if (pathname.startsWith('/agent')) return 'agent';
  if (pathname.startsWith('/records')) return 'records';
  return 'home';
}

export default function BmsWorkspace() {
  const loc = useLocation();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const view = viewOf(loc.pathname);
  const isNew = params.get('new') === '1';
  // /bms?device=…&floor=… 은 늘 그 설비를 연다(진행 화면 "BMS로 →", 등록부 "이 프로파일로 연결" 뒤).
  // new=1(연동 완료 위치 지정)은 평면에 새 핀을 보여 주는 것이 먼저라 상세는 열지 않는다.
  const onBms = loc.pathname === '/bms';
  const linkDevice = useMemo(
    () =>
      onBms && params.get('device') && !isNew
        ? { deviceId: params.get('device') ?? '', floorId: params.get('floor') ?? '' }
        : undefined,
    [onBms, params, isNew],
  );
  const placement = useMemo(() => {
    if (!onBms || !isNew) return undefined;
    const deviceId = params.get('device') ?? '';
    const placed = readBmsPlacement(deviceId);
    return {
      deviceId,
      floorId: params.get('floor') ?? '',
      x: Number(params.get('x')),
      y: Number(params.get('y')),
      deviceName: placed?.deviceName ?? '신규 연동 설비',
      pointLabels: placed?.pointLabels ?? [],
    };
  }, [onBms, isNew, params]);

  const onViewChange = useCallback(
    (next: MainView) => {
      const to = PATH_OF[next];
      if (to !== loc.pathname) navigate(to);
    },
    [loc.pathname, navigate],
  );

  const head = TITLE[view === 'audit' ? 'diagnosis' : view];
  return (
    <div className="ab-content" data-screen={head.title}>
      <header className="ab-pagehead">
        <div>
          <p className="ab-kicker">AUTOBRIDGE / BUILDING OPERATIONS</p>
          <h1 tabIndex={-1}>{head.title}</h1>
          <p>{head.sub}</p>
        </div>
      </header>
      <Suspense fallback={<Loading />}>
        <BmsDashboard
          view={view}
          onViewChange={onViewChange}
          homeExtra={<IntegrationRequestCard />}
          placement={placement}
          linkDevice={linkDevice}
        />
      </Suspense>
    </div>
  );
}
