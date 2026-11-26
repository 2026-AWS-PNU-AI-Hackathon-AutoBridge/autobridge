import type { ReactNode } from 'react';
import { TABS } from '../lib/points';

/** 탭 목록 + 탭 패널. 방향키 · Home · End로 탭을 옮기고 포커스도 따라간다(WAI-ARIA 탭 패턴) */
export function ReviewTabs({
  tab,
  onTab,
  children,
}: {
  tab: number;
  onTab: (tab: number) => void;
  children: ReactNode;
}) {
  function move(from: number, key: string) {
    const last = TABS.length - 1;
    const next =
      key === 'Home'
        ? 0
        : key === 'End'
          ? last
          : (from + (key === 'ArrowRight' ? 1 : last)) % TABS.length;
    onTab(next);
    document.getElementById('tab-' + next)?.focus();
  }
  return (
    <>
      <div className="ab-tabs" role="tablist" aria-label="검토 화면">
        {TABS.map((t, i) => (
          <button
            id={'tab-' + i}
            key={t}
            role="tab"
            aria-selected={tab === i}
            aria-controls="review-panel"
            tabIndex={tab === i ? 0 : -1}
            onClick={() => onTab(i)}
            onKeyDown={(e) => {
              if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
              e.preventDefault();
              move(i, e.key);
            }}
          >
            {t}
          </button>
        ))}
      </div>
      <section
        id="review-panel"
        role="tabpanel"
        aria-labelledby={'tab-' + tab}
        className="ab-reviewpanel"
      >
        {children}
      </section>
    </>
  );
}
