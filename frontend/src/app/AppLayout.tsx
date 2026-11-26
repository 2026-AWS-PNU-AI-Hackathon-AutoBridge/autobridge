import { useCallback, useEffect, useRef, useState } from 'react';
import { Outlet, useLocation } from 'react-router';
import { bmsThemeScope, resetBmsSession } from '@/features/bms';
import { useJobs } from '@/shared/api/queries';
import { isReviewableIntegration } from '@/shared/lib/integrationJobs';
import AppErrorBoundary from './AppErrorBoundary';
import { ChatDock } from './shell/ChatDock';
import { currentLabel } from './shell/nav';
import { ShellHeader } from './shell/ShellHeader';
import { Sidebar } from './shell/Sidebar';
import { NARROW_SCREEN, useMediaQuery } from './shell/useMediaQuery';
import styles from './shell/AppLayout.module.css';

/**
 * 앱 셸: 머리말 · 왼쪽 메뉴 · 본문 · 오른쪽 AI 대화. --bms-* 색 토큰은 이 요소에서 내려 준다.
 *
 * 좁은 화면(1024px 미만)에서는
 * - 접힌 사이드바를 inert로 Tab · 낭독에서 뺀다. 열면 첫 메뉴로, Esc · 바깥으로 닫으면 메뉴 버튼으로 포커스를 옮긴다.
 * - AI 대화창이 화면을 덮으므로 모달로 연다: 머리말 · 사이드바 · 본문을 inert로 막는다.
 */
export default function AppLayout() {
  const jobs = useJobs();
  const loc = useLocation();
  const narrow = useMediaQuery(NARROW_SCREEN);
  const [menuOpen, setMenuOpen] = useState(false);
  const [chat, setChat] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  /** 메뉴를 닫은 뒤 메뉴 버튼으로 포커스를 돌려줄지(링크를 골라 화면이 바뀌면 본문 제목이 받는다) */
  const restoreMenuFocus = useRef(false);

  // 로그아웃 · 세션 만료로 셸이 내려가면 앞 사용자의 화면 기록을 지운다.
  useEffect(() => () => resetBmsSession(), []);

  const closeMenu = useCallback((restoreFocus: boolean) => {
    restoreMenuFocus.current = restoreFocus;
    setMenuOpen(false);
  }, []);

  // 좁은 화면 메뉴는 Esc로 닫는다. 프로필 메뉴가 먼저 Esc를 받으면(defaultPrevented) 메뉴는 그대로 둔다.
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) closeMenu(true);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [menuOpen, closeMenu]);

  // 열면 첫 메뉴로, 닫으면(Esc · 바깥 · 버튼) 메뉴 버튼으로 포커스를 옮긴다. inert가 풀린 뒤라 효과에서 한다.
  useEffect(() => {
    if (!narrow) return;
    if (menuOpen) sidebar.current?.querySelector<HTMLElement>('nav a')?.focus();
    else if (restoreMenuFocus.current) menuButton.current?.focus();
    restoreMenuFocus.current = false;
  }, [menuOpen, narrow]);

  const closeChat = useCallback(() => setChat(false), []);
  const openChat = useCallback(() => {
    setMenuOpen(false);
    setChat(true);
  }, []);

  const review = jobs.data ? jobs.data.items.filter(isReviewableIntegration).length : null;
  /** 좁은 화면에서 대화창이 열려 있으면 뒤쪽 전체를 막는다(모달) */
  const behindChat = narrow && chat;

  return (
    <div className={`ab-app ${bmsThemeScope} ${styles.shell}`} data-chat-open={chat}>
      <a href="#app-content" className={styles.skip} inert={behindChat}>
        본문으로 건너뛰기
      </a>
      <ShellHeader
        crumb={loc.pathname === '/' ? '운영 대시보드' : currentLabel(loc.pathname)}
        reviewCount={review}
        menuOpen={menuOpen}
        menuButtonRef={menuButton}
        onToggleMenu={() => (menuOpen ? closeMenu(true) : setMenuOpen(true))}
        onBrand={() => closeMenu(false)}
        inert={behindChat}
      />
      <Sidebar
        pathname={loc.pathname}
        open={menuOpen}
        inert={narrow && (!menuOpen || chat)}
        reviewCount={review ?? 0}
        onNavigate={() => closeMenu(false)}
        sidebarRef={sidebar}
      />
      {menuOpen && <div className={styles.backdrop} onClick={() => closeMenu(true)} aria-hidden />}

      <div className={styles.mainCol} inert={behindChat}>
        <main id="app-content" className={styles.content}>
          <AppErrorBoundary resetKey={loc.pathname}>
            <Outlet />
          </AppErrorBoundary>
        </main>
      </div>
      <ChatDock open={chat} onOpen={openChat} onClose={closeChat} modal={narrow} />
    </div>
  );
}
