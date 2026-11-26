import { useRouteAnnouncer } from './useRouteAnnouncer';

/**
 * 화면 이동을 화면 낭독기에 알리는 숨은 상태 영역. 라우터 맨 앞에 한 번만 둔다(로그인 화면도 포함).
 * 문서 제목 바꾸기와 본문 제목(h1)으로 포커스 옮기기도 여기서 한다.
 */
export function RouteAnnouncer() {
  const message = useRouteAnnouncer();
  return (
    <p id="route-announcer" className="sr-only" role="status" aria-atomic="true">
      {message}
    </p>
  );
}
