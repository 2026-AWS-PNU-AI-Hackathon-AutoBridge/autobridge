import type { ReactNode } from 'react';
import type { NavIconName } from './nav';

/** 메뉴 아이콘(선 그림, 셸에서 가져옴). 글자와 함께 쓰므로 스크린 리더에서는 숨긴다. */
export function NavIcon({ name }: { name: NavIconName }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      {PATHS[name]}
    </svg>
  );
}

const PATHS: Record<NavIconName, ReactNode> = {
  home: <path d="M3 9.5 10 3.5l7 6M5 8v8.5h10V8" />,
  plus: <path d="M10 4v12M4 10h12" />,
  clock: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6v4l2.5 2.5" />
    </>
  ),
  review: <path d="M3.5 5h2M8 5h8.5M3.5 10h2M8 10h8.5M3.5 15h2M8 15h8.5" />,
  status: (
    <>
      <rect x="3" y="3" width="14" height="14" rx="1" />
      <path d="M7 3v14M10 3v14M13 3v14" />
    </>
  ),
  diagnosis: <path d="M5 17V3.5M5 4h9l-2 3 2 3H5" />,
  experiment: (
    <>
      <rect x="3" y="3" width="14" height="14" rx="1" />
      <path d="M10 3v14M3 10h14" />
    </>
  ),
  agent: <path d="M11 2.5 5 11h4.5L8.5 17.5 15 9h-4.5L11 2.5Z" />,
  records: (
    <>
      <rect x="3.5" y="3" width="13" height="14" rx="1" />
      <path d="M3.5 7h13M3.5 11h13M3.5 14.5h13" />
    </>
  ),
  registry: (
    <>
      <path d="M4 4.5h12v11H4z" />
      <path d="M7 8h6M7 11h6M7 4.5V3M13 4.5V3" />
    </>
  ),
};
