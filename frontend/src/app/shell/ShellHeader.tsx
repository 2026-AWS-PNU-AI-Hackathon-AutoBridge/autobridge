import type { RefObject } from 'react';
import { Link } from 'react-router';
import logoUrl from '@/assets/autobridge-logo.png';
import styles from './AppLayout.module.css';

type Props = {
  /** 머리말 위치 표시(현재 메뉴 이름) */
  crumb: string;
  /** 검토 대기 작업 수. 작업 목록을 아직 못 받았거나 실패하면 null(모름) */
  reviewCount: number | null;
  menuOpen: boolean;
  menuButtonRef: RefObject<HTMLButtonElement | null>;
  onToggleMenu: () => void;
  onBrand: () => void;
  /** 좁은 화면에서 AI 대화창이 열려 있으면 뒤쪽을 막는다 */
  inert: boolean;
};

/**
 * 앱 머리말. 좁은 화면의 상단 줄(로고 · 메뉴 버튼)과 넓은 화면의 머리말(로고 · 위치 · 빠른 작업)을
 * banner 랜드마크 하나로 묶는다. 묶는 요소는 display: contents라 배치는 그대로다.
 */
export function ShellHeader({
  crumb,
  reviewCount,
  menuOpen,
  menuButtonRef,
  onToggleMenu,
  onBrand,
  inert,
}: Props) {
  return (
    <header className={styles.banner} inert={inert}>
      <div className={styles.topbar}>
        <Brand onClick={onBrand} />
        <button
          ref={menuButtonRef}
          type="button"
          className={styles.menuButton}
          aria-expanded={menuOpen}
          aria-controls="app-sidebar"
          aria-label={menuOpen ? '메뉴 닫기' : '메뉴 열기'}
          onClick={onToggleMenu}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 22 22"
            aria-hidden
            focusable="false"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          >
            {menuOpen ? <path d="M5 5l12 12M17 5 5 17" /> : <path d="M4 6h14M4 11h14M4 16h14" />}
          </svg>
        </button>
      </div>

      <div className={`${styles.header} ${styles.brandHeader}`}>
        <Brand onClick={onBrand} />
        <p className={styles.crumb}>
          <b>{crumb}</b>
        </p>
        <nav className={styles.headerLinks} aria-label="헤더 빠른 작업">
          <Link to="/review">
            검토 대기{' '}
            {reviewCount === null ? (
              <>
                <strong aria-hidden="true">—</strong>
                <span className="sr-only">건수 알 수 없음</span>
              </>
            ) : (
              <>
                <strong>{reviewCount}</strong>건
              </>
            )}
          </Link>
          <Link className={styles.headerPrimary} to="/request">
            새 연동 요청
          </Link>
        </nav>
      </div>
    </header>
  );
}

function Brand({ onClick }: { onClick: () => void }) {
  return (
    <Link to="/" className={styles.brand} onClick={onClick} aria-label="AutoBridge 홈">
      <img className={styles.brandLogo} src={logoUrl} width={1086} height={362} alt="AutoBridge" />
    </Link>
  );
}
