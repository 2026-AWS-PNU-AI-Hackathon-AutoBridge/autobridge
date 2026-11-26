/* ⑨ 제어 감사 타임라인 (E3 audit + 화면 감사 기록) */

import type { AuditEntry } from '../../audit/audit-store';
import { mergeAudit, serverAuditEntries } from '../../audit/server-audit';
import type { ControlRequest } from '../../control/control-types';
import { useAudit } from '../../hooks/useAudit';
import bms from '../bms.module.css';
import { timeFormat } from '../MetricValue';
import styles from '../TestDashboard.module.css';
import { Panel } from './Panel';

type Step = { at: number; label: string; tone: 'ok' | 'bad' | 'info' | 'pending' };

/** 단계 색: 실패 = bad, 승인 · 쓰기 · 다시 읽기 확인 = ok, 그 밖 = info */
function stepTone(e: AuditEntry): Step['tone'] {
  if (e.result === '실패') return 'bad';
  return ['승인', '쓰기 완료', '다시 읽어 확인'].includes(e.action) ? 'ok' : 'info';
}

/** 제어 기록을 제안 번호별로 묶는다(대상이 "요청 번호 · 설비" 형식). 최근 6건 */
export function controlAuditRows(
  audit: readonly AuditEntry[],
): [string, { device: string; steps: Step[]; server: boolean }][] {
  const groups = new Map<string, { device: string; steps: Step[]; server: boolean }>();
  for (const e of [...audit].sort((a, b) => a.at - b.at)) {
    if (e.category !== '제어') continue;
    const m = /^(\S+) · (.+)$/.exec(e.target);
    if (!m) continue;
    const [, id = '', device = ''] = m;
    const g = groups.get(id) ?? { device, steps: [] as Step[], server: false };
    g.server ||= e.source === 'server';
    g.steps.push({
      at: e.at,
      label: e.result === '실패' && e.source !== 'server' ? `${e.action} 거부` : e.action,
      tone: stepTone(e),
    });
    groups.set(id, g);
  }
  return [...groups.entries()]
    .sort((a, b) => (b[1].steps.at(-1)?.at ?? 0) - (a[1].steps.at(-1)?.at ?? 0))
    .slice(0, 6);
}

export function ControlAuditTimeline({ requests }: { requests: readonly ControlRequest[] }) {
  const server = serverAuditEntries(requests);
  const rows = controlAuditRows(mergeAudit(useAudit(), server));
  return (
    <Panel
      no="⑨"
      title="제어 감사 타임라인"
      source="run"
      sourceText={server.length > 0 ? '서버 감사 기록 + 화면 감사 기록' : '화면 감사 기록'}
    >
      {rows.length === 0 ? (
        <p className={bms.message}>제어 기록이 없습니다.</p>
      ) : (
        <ul className={styles.audit}>
          {rows.map(([id, g]) => {
            // 서버 기록이 있으면 쓰기 · 다시 읽기 결과가 서버 기록에 있다 — 자리 표시를 붙이지 않는다
            const approved = !g.server && g.steps.some((s) => s.label === '승인');
            const steps: Step[] = approved
              ? [
                  ...g.steps,
                  { at: 0, label: '쓰기 (서버 기록 대기)', tone: 'pending' },
                  { at: 0, label: '다시 읽어 확인 (대기)', tone: 'pending' },
                ]
              : g.steps;
            return (
              <li key={id}>
                <span className={styles.auditId}>
                  {id} · {g.device}
                </span>
                <span className={styles.auditSteps}>
                  {steps.map((s, i) => (
                    <span key={i} className={styles.step} data-tone={s.tone}>
                      {s.label}
                      {s.at > 0 && <small> {timeFormat.format(new Date(s.at))}</small>}
                    </span>
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className={styles.caption}>
        무단·만료·버전 충돌 시도는 거부, 승인 뒤에만 쓰기, 다시 읽어 확인까지 한 줄로 봅니다. 쓰기 ·
        다시 읽기 결과는 서버 감사 기록에서 옵니다.
      </p>
    </Panel>
  );
}
