// 통합 사이드바 메뉴. 연동 흐름과 건물 운영 화면을 한 목록으로 묶는다.
// 경로는 공식 라우트(/request, /jobs, /jobs/:id/review, /bms, /tests, /agent/:jobId, /control, /registry)를 따른다.
// /records는 검사 기록 화면이다.

export type NavIconName =
  | 'home'
  | 'plus'
  | 'clock'
  | 'review'
  | 'status'
  | 'diagnosis'
  | 'experiment'
  | 'agent'
  | 'records'
  | 'registry';

export type NavItem = {
  to: string;
  label: string;
  icon: NavIconName;
  group: 'integration' | 'building' | 'home';
  match: (pathname: string) => boolean;
};

const starts = (prefix: string) => (p: string) => p === prefix || p.startsWith(prefix + '/');
const isReview = (p: string) => p === '/review' || /^\/jobs\/[^/]+\/review$/.test(p);

export const NAV_ITEMS: readonly NavItem[] = [
  { to: '/', label: '홈', icon: 'home', group: 'home', match: (p) => p === '/' },
  {
    to: '/request',
    label: '연동 요청',
    icon: 'plus',
    group: 'integration',
    match: starts('/request'),
  },
  {
    to: '/jobs',
    label: '처리 진행',
    icon: 'clock',
    group: 'integration',
    match: (p) => starts('/jobs')(p) && !isReview(p),
  },
  { to: '/review', label: '검토 · 승인', icon: 'review', group: 'integration', match: isReview },
  {
    to: '/registry',
    label: '설비 등록부',
    icon: 'registry',
    group: 'integration',
    match: starts('/registry'),
  },
  { to: '/bms', label: 'BMS 현황', icon: 'status', group: 'building', match: starts('/bms') },
  {
    to: '/control',
    label: '진단 · 제어',
    icon: 'diagnosis',
    group: 'building',
    match: starts('/control'),
  },
  {
    to: '/tests',
    label: '시험 측정',
    icon: 'experiment',
    group: 'building',
    match: starts('/tests'),
  },
  { to: '/agent', label: 'Agent 기록', icon: 'agent', group: 'building', match: starts('/agent') },
  {
    to: '/records',
    label: '검사 기록',
    icon: 'records',
    group: 'building',
    match: starts('/records'),
  },
];

export const NAV_GROUPS: readonly { id: NavItem['group']; label: string | null }[] = [
  { id: 'home', label: null },
  { id: 'integration', label: '설비 연동' },
  { id: 'building', label: '건물 운영 · BMS' },
];

const NOT_FOUND = '페이지를 찾을 수 없음';

/** 현재 경로의 메뉴 이름(머리말 위치 표시용) */
export function currentLabel(pathname: string): string {
  return NAV_ITEMS.find((i) => i.match(pathname))?.label ?? NOT_FOUND;
}

/** 메뉴에 없는 화면과 상세 화면의 이름. 앞에서부터 맞는 것을 쓴다 */
const SCREENS: readonly [RegExp, string][] = [
  [/^\/$/, '운영 대시보드'],
  [/^\/login\/?$/, '로그인'],
  [/^\/privacy\/?$/, '개인정보처리방침'],
  [/^\/jobs\/[^/]+\/review\/?$/, '검토 · 승인'],
  [/^\/jobs\/[^/]+\/complete\/?$/, '연동 완료 · 위치 지정'],
  [/^\/jobs\/[^/]+\/?$/, '작업 진행 상세'],
  [/^\/registry\/[^/]+\/?$/, '설비 등록부 상세'],
  [/^\/agent\/[^/]+\/?$/, 'Agent 기록 상세'],
];

/** 앱 이름. 문서 제목은 "<화면 이름> · AutoBridge"다 */
export const APP_NAME = 'AutoBridge';

/**
 * 경로의 화면 이름. 문서 제목과 화면 이동 알림에 쓴다. 메뉴 화면은 메뉴 이름을, 상세 화면은
 * "… 상세"를 쓴다. 모르는 경로는 "페이지를 찾을 수 없음"이다.
 */
export function screenName(pathname: string): string {
  const screen = SCREENS.find(([pattern]) => pattern.test(pathname));
  if (screen) return screen[1];
  return currentLabel(pathname);
}

/** 문서 제목: "<화면 이름> · AutoBridge" */
export function documentTitle(pathname: string): string {
  return `${screenName(pathname)} · ${APP_NAME}`;
}
