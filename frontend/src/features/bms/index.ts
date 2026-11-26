// BMS 기능의 공개 항목. 앱(app/)은 이 파일을 통해서만 BMS 기능을 쓴다.
import { lazy } from 'react';
import bms from './components/bms.module.css';

/** BMS 대시보드. 3D · 차트가 커서 첫 화면 묶음에 넣지 않고 따로 불러온다. 쓰는 쪽에서 <Suspense>로 감싼다. */
export const BmsDashboard = lazy(() =>
  import('./components/BmsDashboard').then((m) => ({ default: m.BmsDashboard })),
);
export type { MainView } from './components/BmsDashboard';

/** 셸 전체에 --bms-* 토큰을 내려 주는 클래스 */
export const bmsThemeScope = bms.themeScope ?? '';

/** 로그아웃 · 세션 만료 때 이 탭에 남은 화면 기록(감사 · 진단 · 시연 주입)을 지운다. */
export function resetBmsSession(): void {
  void import('./session').then((m) => m.resetSession());
}
