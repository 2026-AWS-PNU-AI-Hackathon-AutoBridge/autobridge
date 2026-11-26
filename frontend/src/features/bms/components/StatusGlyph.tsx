import type { DeviceStatus } from '../types';
import styles from './bms.module.css';

/** 상태 모양 표시. 장식용이므로 옆에 반드시 상태 글자를 함께 둔다. */
export function StatusGlyph({ status }: { status: DeviceStatus | null }) {
  return (
    <span aria-hidden className={`${styles.tone} ${styles.glyph}`} data-status={status ?? 'none'} />
  );
}
