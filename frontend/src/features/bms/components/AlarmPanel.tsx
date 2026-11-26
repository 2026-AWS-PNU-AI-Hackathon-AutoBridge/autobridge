import { useEffect, useRef, useState } from 'react';
import { describeApiError } from '@/shared/api/errors';
import type { AlarmItem } from '../dashboard-types';
import type { FloorConfig } from '../types';
import styles from './AlarmPanel.module.css';
import bms from './bms.module.css';
import { timeFormat } from './MetricValue';
import { STATUS_LABEL } from './status';
import { StatusGlyph } from './StatusGlyph';

type Props = {
  alarms: readonly AlarmItem[];
  floors: readonly FloorConfig[];
  onFocusDevice: (floorId: string, deviceId: string) => void;
  /** 경보 확인(E7). 실패하면 던진다 — 패널이 그 줄에 오류를 보인다 */
  onAcknowledge: (deviceId: string) => Promise<void>;
  /** 시연 주입 중인 설비 id */
  injectedIds?: ReadonlySet<string>;
};

const viewId = (deviceId: string) => `bms-alarm-view-${deviceId}`;
const ackId = (deviceId: string) => `bms-alarm-ack-${deviceId}`;

/** 이상·경보 목록. C1이 준 설비 상태를 그대로 모은다(프론트에서 새로 판정하지 않는다). */
export function AlarmPanel({ alarms, floors, onFocusDevice, onAcknowledge, injectedIds }: Props) {
  const active = alarms.filter((a) => !a.acknowledged).length;
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [errors, setErrors] = useState<Record<string, string>>({});
  // 확인 버튼은 누르는 동안 꺼졌다가 성공하면 사라진다. 포커스가 body로 빠지지 않게
  // 성공하면 같은 줄의 "보기"로, 실패하면 다시 켜진 "확인"으로 옮긴다
  const [focusTo, setFocusTo] = useState<{ id: string; n: number } | null>(null);
  const moved = useRef(0);
  useEffect(() => {
    if (!focusTo || focusTo.n === moved.current) return;
    const el = document.getElementById(focusTo.id);
    if (!el || (el as HTMLButtonElement).disabled) return; // 다음 렌더에 다시 본다
    moved.current = focusTo.n;
    el.focus();
  });

  async function acknowledge(deviceId: string) {
    if (busy.has(deviceId)) return;
    setBusy((b) => new Set(b).add(deviceId));
    setErrors(({ [deviceId]: _old, ...rest }) => rest);
    try {
      await onAcknowledge(deviceId);
      setFocusTo((f) => ({ id: viewId(deviceId), n: (f?.n ?? 0) + 1 }));
    } catch (error) {
      setErrors((e) => ({ ...e, [deviceId]: describeApiError(error) }));
      setFocusTo((f) => ({ id: ackId(deviceId), n: (f?.n ?? 0) + 1 }));
    } finally {
      setBusy((b) => {
        const next = new Set(b);
        next.delete(deviceId);
        return next;
      });
    }
  }
  const floorLabel = (id: string) => floors.find((f) => f.id === id)?.label ?? id;

  return (
    <section id="bms-alarms" className={styles.panel} aria-labelledby="bms-alarm-title">
      <div className={styles.head}>
        <h2 id="bms-alarm-title" className={styles.title}>
          이상·경보
        </h2>
        <span className={styles.count} data-active={active > 0}>
          {active}
          <span className={styles.countUnit}>건</span>
        </span>
      </div>
      <p className={styles.note}>
        서버가 판정한 설비 상태입니다. 화면에서 임계값으로 새로 판정하지 않습니다.
      </p>
      {/* 경보 개수 변화는 대시보드의 상태 알림 한 곳에서만 알린다(같은 말을 두 번 듣지 않게) */}
      <p className={bms.srOnly}>{`확인하지 않은 경보 ${active}건`}</p>

      {alarms.length === 0 ? (
        <p className={styles.empty}>현재 경보가 없습니다.</p>
      ) : (
        <ul className={styles.list}>
          {alarms.map((a) => (
            <li
              key={a.deviceId}
              className={`${styles.item} ${bms.tone}`}
              data-status={a.status}
              data-ack={a.acknowledged}
            >
              <div className={styles.itemMain}>
                <span className={styles.status}>
                  <StatusGlyph status={a.status} />
                  {STATUS_LABEL[a.status]}
                </span>
                <span className={styles.name}>{a.deviceName}</span>
                {injectedIds?.has(a.deviceId) && <span className={bms.injectTag}>시연 주입</span>}
                <span className={styles.meta}>
                  {floorLabel(a.floorId)} · {a.location} · 처음 본 시각{' '}
                  <time dateTime={a.firstSeenAt}>{timeFormat.format(new Date(a.firstSeenAt))}</time>
                </span>
              </div>
              <div className={styles.actions}>
                <button
                  id={viewId(a.deviceId)}
                  type="button"
                  className={styles.view}
                  onClick={() => onFocusDevice(a.floorId, a.deviceId)}
                  aria-label={`${a.deviceName} 설비 카드 보기`}
                >
                  보기
                </button>
                {a.acknowledged ? (
                  <span className={styles.acked} title={a.ack?.note ?? undefined}>
                    {a.ack
                      ? `확인함 · ${a.ack.by} ${timeFormat.format(new Date(a.ack.at))}`
                      : '확인함'}
                  </span>
                ) : (
                  <button
                    id={ackId(a.deviceId)}
                    type="button"
                    className={styles.ack}
                    disabled={busy.has(a.deviceId)}
                    onClick={() => void acknowledge(a.deviceId)}
                    aria-label={`${a.deviceName} 경보 확인`}
                  >
                    {busy.has(a.deviceId) ? '확인 중…' : '확인'}
                  </button>
                )}
              </div>
              {errors[a.deviceId] && (
                <p role="alert" className={styles.meta}>
                  경보 확인을 저장하지 못했습니다: {errors[a.deviceId]}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className={styles.foot}>“확인”은 누가 · 언제 확인했는지 서버에 남깁니다.</p>
    </section>
  );
}
