import { useEffect } from 'react';

/**
 * 요소를 브라우저 창 높이에 딱 맞춘다(페이지 스크롤 없이 한 화면에 보이게).
 * 요소 위쪽 머리말 높이를 재서, 페이지 맨 위에서 볼 때 요소 아래 끝이 창 바닥(gap px 위)에 오도록
 * 높이를 CSS 변수 --bms-fit-h로 넣는다. 요소 아래에 다른 내용이 더 있어도 된다(스크롤해서 내려감).
 * 실제로 높이를 고정할지는 CSS([data-fit], 넓은 화면)가 정한다.
 * 요소는 콜백 ref(useState)로 넘긴다. 첫 렌더에 요소가 없다가 나중에 생겨도 다시 잰다.
 */
export function useFitHeight(el: HTMLElement | null, enabled: boolean, min = 520, gap = 12) {
  useEffect(() => {
    if (!el || !enabled) return;
    // requestAnimationFrame은 숨은 탭에서 멈추므로 바로 잰다(값이 같으면 다시 그리지 않음).
    const measure = () => {
      const rect = el.getBoundingClientRect();
      const top = rect.top + window.scrollY;
      const h = `${Math.max(min, Math.floor(window.innerHeight - top - gap))}px`;
      if (el.style.getPropertyValue('--bms-fit-h') !== h) el.style.setProperty('--bms-fit-h', h);
    };
    measure();
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    if (el.parentElement) ro.observe(el.parentElement);
    return () => {
      window.removeEventListener('resize', measure);
      ro.disconnect();
      el.style.removeProperty('--bms-fit-h');
    };
  }, [el, enabled, min, gap]);
}
