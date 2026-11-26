import type { Equipment } from '../equipment';

// 설비 종류 그림(16×16, evenodd). 2D SVG 아이콘과 3D 캔버스 텍스처가 같은 경로를 쓴다.
export const EQUIPMENT_GLYPH: Record<Equipment, readonly string[]> = {
  // 큰 번개
  electric: ['M9.2 1.2 3.2 9h4l-1.1 5.8L12.8 7H8.6l.6-5.8Z'],
  // 물방울 + 흐름 화살표
  pump: [
    'M7 1.6S2.6 6.6 2.6 9.6a4.4 4.4 0 0 0 8.8 0C11.4 6.6 7 1.6 7 1.6Z M5.4 9.6a1.6 1.6 0 0 0 1.6 1.6v1.1a2.7 2.7 0 0 1-2.7-2.7h1.1Z',
    'M12 5.2h2.6L13.3 3.6Z M12.6 5.2h1.4v3.4h-1.4Z',
  ],
  // 배터리 (테두리 + 충전 칸 2개)
  battery: [
    'M1.6 4.6h11v6.8h-11Z M3 6v4h8.2V6Z M12.6 6.6h1.8v2.8h-1.8Z M4 6.9h2.6v2.2H4Z M7.4 6.9H10v2.2H7.4Z',
  ],
  // 발전기: 고리 + 번개
  generator: [
    'M8 1.3a6.7 6.7 0 1 1 0 13.4A6.7 6.7 0 0 1 8 1.3Z M8 2.9a5.1 5.1 0 1 0 0 10.2A5.1 5.1 0 0 0 8 2.9Z M9 4 5.5 8.6h2.3l-.7 3.4 3.5-4.6H8.3L9 4Z',
  ],
};

/** 2D 화면용 설비 종류 아이콘. 장식용이므로 옆에 글자를 함께 둔다. */
export function EquipmentIcon({
  equipment,
  className,
  size = 16,
}: {
  equipment: Equipment;
  className?: string;
  size?: number;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden
      focusable="false"
    >
      {EQUIPMENT_GLYPH[equipment].map((d, i) => (
        <path key={i} d={d} fill="currentColor" fillRule="evenodd" />
      ))}
    </svg>
  );
}
