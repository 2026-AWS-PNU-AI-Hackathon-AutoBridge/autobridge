import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * 가로(또는 세로)로 넘치면 스크롤되는 감싸개(.ab-tablewrap). 실제로 넘칠 때만 Tab으로 닿는 이름 붙은
 * 영역(role="region", tabIndex=0)이 되어 키보드로 방향키 스크롤을 할 수 있다(WCAG 2.1.1). 넘치지 않으면
 * 평범한 div라 Tab 순서와 랜드마크 목록을 늘리지 않는다.
 */
export function ScrollRegion({
  label,
  className = 'ab-tablewrap',
  children,
}: {
  /** 영역 이름(예: "버전 기록 표") */
  label: string;
  className?: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () =>
      setScrollable(el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
    measure();
    if (typeof ResizeObserver !== 'function') return;
    // 감싸개 폭(창 크기)과 안쪽 내용(행이 늘어남)이 바뀔 때 다시 잰다
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    for (const child of Array.from(el.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [children]);

  return (
    <div
      ref={ref}
      className={className}
      {...(scrollable ? { tabIndex: 0, role: 'region', 'aria-label': label } : {})}
    >
      {children}
    </div>
  );
}
