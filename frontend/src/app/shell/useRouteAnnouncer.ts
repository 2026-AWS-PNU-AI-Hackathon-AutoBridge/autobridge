import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { documentTitle, screenName } from './nav';

/** 화면을 옮긴 뒤 본문 제목이 늦게 그려지면(지연 로딩) 이 시간까지 기다린다 */
const WAIT_MS = 5_000;

/** 본문 제목. 앱 셸 안이면 main의 h1, 로그인 · 개인정보처럼 셸 밖이면 첫 h1 */
function findHeading(): HTMLElement | null {
  return document.querySelector<HTMLElement>('main h1') ?? document.querySelector('h1');
}

/**
 * 본문 제목으로 포커스를 옮긴다. 제목이 아직 없거나(지연 로딩) 앞 화면의 제목이 곧 사라지면 새 제목이
 * 생길 때까지 지켜본다. 그 사이 화면 코드가 다른 곳(입력칸 · 상세 제목 등)으로 포커스를 옮기면 그 뜻을
 * 따르고 멈춘다. 돌려주는 함수를 부르면 지켜보기를 멈춘다.
 */
export function focusMainHeading(before: Element | null = document.activeElement): () => void {
  let target: HTMLElement | null = null;
  let stopped = false;

  const check = () => {
    if (stopped) return;
    const active = document.activeElement;
    if (target?.isConnected && active === target) return;
    const movedByScreen =
      active && active !== document.body && active !== before && active !== target;
    if (movedByScreen) return stop();
    const heading = findHeading();
    if (!heading) return;
    if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1;
    heading.focus();
    target = heading;
  };
  const observer = new MutationObserver(check);
  const timer = setTimeout(() => stop(), WAIT_MS);
  function stop() {
    stopped = true;
    observer.disconnect();
    clearTimeout(timer);
  }
  observer.observe(document.body, { childList: true, subtree: true });
  check();
  return stop;
}

/**
 * 경로가 바뀔 때마다 문서 제목을 "<화면 이름> · AutoBridge"로 바꾼다. 첫 화면이 아니면 본문 제목(h1)으로
 * 포커스를 옮기고, 돌려준 알림 문장("<화면 이름> 화면")을 숨긴 상태 영역에 넣게 한다.
 * 같은 화면 안에서 검색어(?device= 등)만 바뀌면 아무것도 하지 않는다.
 */
export function useRouteAnnouncer(): string {
  const { pathname } = useLocation();
  const shown = useRef<string | null>(null);
  const before = useRef<Element | null>(null);
  const [message, setMessage] = useState('');

  // 화면 코드(autoFocus · 마운트 효과)가 포커스를 옮기기 전의 위치를 적어 둔다. 이 컴포넌트는 라우트보다
  // 앞에 있어 레이아웃 효과가 화면들의 효과보다 먼저 돈다
  useLayoutEffect(() => {
    before.current = document.activeElement;
  }, [pathname]);

  useEffect(() => {
    document.title = documentTitle(pathname);
    // 첫 화면(새로 열기 · 새로고침)은 알리지 않는다. 개발 모드의 효과 두 번 실행도 여기서 걸러진다
    const previous = shown.current;
    shown.current = pathname;
    if (previous === null || previous === pathname) return;
    const stopFocus = focusMainHeading(before.current);
    // 같은 문장이 이어서 들어가도 읽히도록 비웠다가 잠시 뒤 채운다
    const clear = setTimeout(() => setMessage(''), 0);
    const timer = setTimeout(() => setMessage(`${screenName(pathname)} 화면`), 100);
    return () => {
      stopFocus();
      clearTimeout(clear);
      clearTimeout(timer);
    };
  }, [pathname]);

  return message;
}
