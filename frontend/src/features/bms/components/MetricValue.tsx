import type { DeviceKind } from '../types';
import styles from './bms.module.css';

export const numberFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 });
export const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
});

/** 값과 단위. 값이 없으면 "—"로 표시한다(값을 지어내지 않는다). */
export function Value({ value, unit }: { value: number | null | undefined; unit: string }) {
  if (value === null || value === undefined) {
    return (
      <span className={styles.empty}>
        —<span className={styles.srOnly}>값 없음</span>
      </span>
    );
  }
  return (
    <>
      {numberFormat.format(value)}
      <span className={styles.unit}>{unit}</span>
    </>
  );
}

export function formatPlain(value: number | null | undefined, unit: string): string {
  return value === null || value === undefined ? '—' : `${numberFormat.format(value)} ${unit}`;
}

export const KIND_LABEL: Record<DeviceKind, string> = {
  'power-meter': '전력미터',
};

/** 설비 종류 아이콘: 전력미터 = 번개 */
export function KindIcon({ kind }: { kind: DeviceKind }) {
  return (
    <svg
      className={styles.kindIcon}
      viewBox="0 0 16 16"
      aria-hidden
      focusable="false"
      data-kind={kind}
    >
      <path d="M9.2 1.5 3.5 9h3.8l-1 5.5L12.5 7H8.6l.6-5.5Z" fill="currentColor" />
    </svg>
  );
}
