import { useEffect, useRef, useState, type RefObject } from 'react';
import { Link, useNavigate } from 'react-router';
import { useLogout } from '@/shared/api/useLogout';
import { NAV_GROUPS, NAV_ITEMS } from './nav';
import { NavIcon } from './NavIcon';
import styles from './AppLayout.module.css';

type Props = {
  pathname: string;
  open: boolean;
  /** 좁은 화면에서 접혀 있거나 대화창이 열려 있으면 Tab · 낭독에서 뺀다 */
  inert: boolean;
  reviewCount: number;
  /** 메뉴 링크를 골랐을 때(좁은 화면이면 메뉴를 닫는다) */
  onNavigate: () => void;
  sidebarRef: RefObject<HTMLElement | null>;
};

/** 왼쪽 주 메뉴와 아래 프로필 메뉴 */
export function Sidebar({ pathname, open, inert, reviewCount, onNavigate, sidebarRef }: Props) {
  return (
    <aside
      id="app-sidebar"
      ref={sidebarRef}
      className={styles.sidebar}
      data-open={open}
      inert={inert}
    >
      <nav aria-label="주 메뉴">
        {NAV_GROUPS.map((g) => (
          <div key={g.id}>
            {g.label && <p className={styles.section}>{g.label}</p>}
            <ul className={styles.navList}>
              {NAV_ITEMS.filter((i) => i.group === g.id).map((item) => (
                <li key={item.to}>
                  <Link
                    to={item.to}
                    className={styles.navItem}
                    aria-current={item.match(pathname) ? 'page' : undefined}
                    onClick={onNavigate}
                    title={item.label}
                  >
                    <span className={styles.navIcon}>
                      <NavIcon name={item.icon} />
                    </span>
                    <span className={styles.navLabel}>{item.label}</span>
                    {item.to === '/review' && reviewCount > 0 && (
                      <span className={styles.navCount}>
                        {reviewCount}
                        <span className="sr-only">건 검토 대기</span>
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
      <ProfileMenu />
    </aside>
  );
}

/**
 * 프로필 메뉴(로그아웃). Esc로 닫으면 프로필 버튼으로 포커스를 돌려주고, 같은 Esc로 좁은 화면 메뉴까지
 * 닫히지 않게 이벤트를 먼저 잡는다(capture). 바깥을 누르면 포커스는 그대로 두고 닫는다.
 */
function ProfileMenu() {
  const navigate = useNavigate();
  const logout = useLogout();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
      button.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (root.current && !root.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointer);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  async function signOut() {
    try {
      await logout.mutateAsync();
      setOpen(false);
      navigate('/login', { replace: true });
    } catch {
      // 메뉴를 열어 둬 다시 시도할 수 있게 한다.
    }
  }

  return (
    <div className={styles.footer} ref={root}>
      <button
        ref={button}
        type="button"
        className={styles.profileButton}
        aria-label="사용자 프로필"
        aria-expanded={open}
        aria-controls="profile-menu"
        onClick={() => setOpen((value) => !value)}
      >
        <svg
          viewBox="0 0 24 24"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <circle cx="12" cy="8" r="3.5" />
          <path d="M5.5 20c.5-3.5 2.8-5.5 6.5-5.5s6 2 6.5 5.5" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <div id="profile-menu" className={styles.profileMenu}>
          <button type="button" disabled={logout.isPending} onClick={() => void signOut()}>
            로그아웃
          </button>
          {logout.isError && <span role="alert">로그아웃에 실패했습니다. 다시 시도해 주세요.</span>}
        </div>
      )}
    </div>
  );
}
