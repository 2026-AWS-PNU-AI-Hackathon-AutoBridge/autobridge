import { describeApiError } from '@/shared/api/errors';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { EXECUTION_NOTE, REQUEST_STATUS_LABEL } from '../control/control-format';
import type { ControlRequest } from '../control/control-types';
import { ACK_NOTE_MAX, ackAlarm } from '../data/alarm-ack';
import {
  diagnosisPolicyText,
  requestDiagnosis,
  startDiagnosis,
} from '../diagnosis/diagnosis-service';
import { diagnosisStore, recKey } from '../diagnosis/diagnosis-store';
import type { DiagnosisJob, Finding, Recommendation } from '../diagnosis/diagnosis-types';
import { useNow } from '../hooks/useNow';
import type { DeviceSummary, FloorConfig } from '../types';
import bms from './bms.module.css';
import styles from './DiagnosisPanel.module.css';
import { timeFormat } from './MetricValue';
import { STATUS_LABEL } from './status';
import { StatusGlyph } from './StatusGlyph';

type Props = {
  devices: readonly DeviceSummary[];
  floors: readonly FloorConfig[];
  requests: readonly ControlRequest[];
  onOpenDetail: (deviceId: string) => void;
  onShowQueue: (requestId: string) => void;
};

function nowMs(): number {
  return Date.now();
}

/**
 * 진단: 처음 열면 이상 설비의 최근 리포트(E2)를 읽고, 버튼은 새 진단(E6 → A5로 끝을 기다림 → E2)을 시작한다.
 */
export function DiagnosisPanel(props: Props) {
  const { devices, floors } = props;
  const store = useSyncExternalStore(
    diagnosisStore.subscribe,
    diagnosisStore.getState,
    diagnosisStore.getState,
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [pick, setPick] = useState('');
  const inFlightIds = useRef(new Set<string>());

  const abnormal = devices.filter((d) => d.status !== 'normal');
  const others = devices.filter((d) => d.status === 'normal');
  const shown = [...abnormal, ...others.filter((d) => store.jobs.has(d.id))];

  /** fresh = 새 진단(E6). false면 최근 리포트(E2)만 읽는다(처음 열 때) */
  async function request(device: DeviceSummary, fresh = true) {
    // 같은 설비 요청이 진행 중이면 다시 보내지 않는다
    if (inFlightIds.current.has(device.id)) return;
    inFlightIds.current.add(device.id);
    setBusy((b) => new Set(b).add(device.id));
    setErrors((prev) => {
      const next = { ...prev };
      delete next[device.id];
      return next;
    });
    try {
      const res = fresh
        ? await startDiagnosis(device.id, device.name)
        : await requestDiagnosis(device.id, device.name);
      if (res.job) diagnosisStore.upsertJob(res.job);
    } catch (error) {
      setErrors((e) => ({ ...e, [device.id]: describeApiError(error) }));
    } finally {
      inFlightIds.current.delete(device.id);
      setBusy((b) => {
        const n = new Set(b);
        n.delete(device.id);
        return n;
      });
    }
  }

  // 처음 열었을 때 진단 기록이 없으면 이상 설비를 한 번 진단한다.
  const autoRan = useRef(false);
  useEffect(() => {
    if (autoRan.current || devices.length === 0 || diagnosisStore.getState().jobs.size > 0) return;
    autoRan.current = true;
    for (const d of devices.filter((x) => x.status !== 'normal')) void requestRef.current(d, false);
  }, [devices]);
  const requestRef = useRef(request);
  useEffect(() => {
    requestRef.current = request;
  });

  const floorLabel = (id: string) => floors.find((f) => f.id === id)?.label ?? id;

  return (
    <div className={styles.panel}>
      <div className={styles.head}>
        <div>
          <h2 className={styles.title} tabIndex={-1}>
            진단·제안
          </h2>
        </div>
        <button
          type="button"
          className={bms.buttonAccent}
          disabled={abnormal.length === 0}
          onClick={() => abnormal.forEach((d) => void request(d))}
        >
          이상 설비 전체 진단
        </button>
      </div>
      <p className={styles.policy}>{diagnosisPolicyText()}</p>

      <div className={styles.runBar}>
        <label className={styles.runSelect}>
          <span>다른 설비 진단</span>
          <select value={pick} onChange={(e) => setPick(e.target.value)}>
            <option value="">설비 선택</option>
            {others.map((d) => (
              <option key={d.id} value={d.id}>
                {floorLabel(d.floorId)} · {d.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={bms.button}
          disabled={!pick}
          onClick={() => {
            const d = devices.find((x) => x.id === pick);
            if (d) void request(d);
            setPick('');
          }}
        >
          진단 요청
        </button>
      </div>

      {shown.length === 0 ? (
        <p className={styles.empty}>
          이상 설비가 없습니다. 다른 설비는 위에서 골라 진단할 수 있습니다.
        </p>
      ) : (
        <ul className={styles.findings}>
          {shown.map((d) => (
            <DeviceDiagnosis
              key={d.id}
              device={d}
              floorLabel={floorLabel(d.floorId)}
              job={store.jobs.get(d.id) ?? null}
              busy={busy.has(d.id)}
              error={errors[d.id] ?? null}
              onRequest={() => void request(d)}
              {...props}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function DeviceDiagnosis({
  device,
  floorLabel,
  job,
  busy,
  error,
  onRequest,
  requests,
  onOpenDetail,
  onShowQueue,
}: Props & {
  device: DeviceSummary;
  floorLabel: string;
  job: DiagnosisJob | null;
  busy: boolean;
  error: string | null;
  onRequest: () => void;
}) {
  const f = job?.finding ?? null;
  return (
    <li className={`${styles.finding} ${bms.tone}`} data-status={device.status}>
      <div className={styles.findingHead}>
        <span className={styles.sev}>
          <StatusGlyph status={device.status} />
          {STATUS_LABEL[device.status]}
        </span>
        <h3 className={styles.findingTitle}>
          {device.name.startsWith(floorLabel) ? device.name : `${floorLabel} ${device.name}`}
        </h3>
        {f?.injected && <span className={bms.injectTag}>시연 주입</span>}
        <button type="button" className={styles.link} onClick={() => onOpenDetail(device.id)}>
          설비 상세
        </button>
      </div>

      <div className={styles.jobLine}>
        {job ? (
          <>
            {!job.reportOnly && <span className={styles.jobId}>{job.jobId}</span>}
            <span className={styles.jobState} data-state={job.status}>
              {job.status === 'RUNNING'
                ? '진단 중 · 운영 Agent가 원인을 살피는 중…'
                : job.status === 'DONE'
                  ? '완료'
                  : '실패'}
            </span>
            <span className={styles.recNote}>
              요청 {timeFormat.format(new Date(job.requestedAt))}
              {job.completedAt && ` · 완료 ${timeFormat.format(new Date(job.completedAt))}`}
            </span>
          </>
        ) : (
          <span className={styles.recNote}>아직 진단하지 않았습니다.</span>
        )}
        <button
          type="button"
          className={bms.button}
          onClick={onRequest}
          disabled={busy || job?.status === 'RUNNING'}
        >
          {busy ? '요청 중…' : job ? '다시 진단' : '진단 요청'}
        </button>
      </div>

      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {job?.status === 'FAILED' && <p className={styles.error}>진단 작업 실패: {job.error}</p>}
      {job?.status === 'DONE' && !f && (
        <p className={styles.empty}>이 시점에는 이상 근거를 찾지 못했습니다.</p>
      )}

      {job?.status === 'DONE' && f && (
        <>
          <div className={styles.cols}>
            <section>
              <h4 className={styles.colTitle}>관측 근거</h4>
              <ul className={styles.bullets}>
                {f.evidence.map((e) => (
                  <li key={e}>{e}</li>
                ))}
              </ul>
            </section>
            <section>
              <h4 className={styles.colTitle}>가능한 원인 (추정)</h4>
              <ul className={styles.bullets}>
                {f.causes.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </section>
          </div>
          <section>
            <h4 className={styles.colTitle}>권고</h4>
            <ul className={styles.recs}>
              {f.recommendations.map((r) => (
                <RecommendationRow
                  key={r.id}
                  job={job}
                  finding={f}
                  rec={r}
                  requests={requests}
                  onShowQueue={onShowQueue}
                />
              ))}
            </ul>
          </section>
        </>
      )}
    </li>
  );
}

function RecommendationRow({
  job,
  finding,
  rec,
  requests,
  onShowQueue,
}: {
  job: DiagnosisJob;
  finding: Finding;
  rec: Recommendation;
  requests: readonly ControlRequest[];
  onShowQueue: (requestId: string) => void;
}) {
  const key = recKey(job.jobId, rec.id);
  const store = useSyncExternalStore(
    diagnosisStore.subscribe,
    diagnosisStore.getState,
    diagnosisStore.getState,
  );
  const action = store.actions.get(key) ?? null;
  const [mode, setMode] = useState<'idle' | 'done' | 'dismiss'>('idle');
  const [note, setNote] = useState('');
  const now = useNow(1_000);

  const proposal = rec.type === 'control' ? job.proposals[rec.id] : undefined;
  const request =
    proposal && 'requestId' in proposal
      ? (requests.find((r) => r.id === proposal.requestId) ?? null)
      : null;
  const left = request?.expiresAt && now > 0 ? Date.parse(request.expiresAt) - now : null;

  const [saving, setSaving] = useState(false);

  /**
   * 조치 기록 · 해당 없음. 그 설비의 경보 확인 메모(E7 note)로 서버에 남긴다 — 조치 기록 전용 API는 없다.
   * 서버 저장이 실패하면 이 화면 감사 기록에만 남기고 실패 이유를 함께 보인다.
   */
  async function record(kind: 'done' | 'dismissed') {
    const text = note.trim();
    if (!text || saving) return;
    const label = kind === 'done' ? '조치 완료' : '해당 없음';
    let server: 'E7' | null = null;
    let serverError: string | null = null;
    setSaving(true);
    try {
      await ackAlarm(finding.deviceId, `[${label}] ${rec.text} · ${text}`.slice(0, ACK_NOTE_MAX));
      server = 'E7';
    } catch (error) {
      serverError = describeApiError(error);
    } finally {
      setSaving(false);
    }
    diagnosisStore.setAction(
      key,
      { kind, note: text, at: nowMs(), server, serverError },
      {
        action: kind === 'done' ? '조치 완료 기록' : '권고 해당 없음 처리',
        target: `${job.jobId} · ${finding.deviceName}`,
        detail: `${rec.text} · 메모: ${text}${
          server
            ? ' · 서버 경보 확인 메모에 남김'
            : serverError
              ? ` · 서버 저장 실패(${serverError}) — 이 화면 기록에만 남음`
              : ''
        }`,
      },
    );
    setMode('idle');
    setNote('');
  }

  return (
    <li className={styles.rec} data-type={rec.type}>
      <div className={styles.recMain}>
        <span className={styles.recType}>{rec.type === 'control' ? '제어 제안' : '점검 권고'}</span>
        <span className={styles.recText}>{rec.text}</span>
        {rec.reason && <span className={styles.recNote}>이유: {rec.reason}</span>}
      </div>

      {rec.type === 'control' && (
        <div className={styles.recState}>
          {!proposal && <span className={styles.recNote}>제안 등록 대기</span>}
          {proposal && 'error' in proposal && (
            <span className={styles.error}>제안을 만들지 못했습니다: {proposal.error}</span>
          )}
          {proposal && 'requestId' in proposal && (
            <>
              <span className={styles.reqBadge} data-status={request?.status ?? 'pending'}>
                {proposal.requestId} · {request ? REQUEST_STATUS_LABEL[request.status] : '확인 중'}
              </span>
              {request?.status === 'pending' && left !== null && (
                <span className={styles.recNote}>
                  만료까지 {Math.max(0, Math.ceil(left / 60_000))}분 이내
                </span>
              )}
              {request?.status === 'approved' && (
                <span className={styles.recNote}>{EXECUTION_NOTE[request.execution]}</span>
              )}
              <button
                type="button"
                className={styles.link}
                onClick={() => onShowQueue(proposal.requestId)}
              >
                승인 대기열에서 보기
              </button>
            </>
          )}
        </div>
      )}

      {rec.type === 'inspection' && action && (
        <div className={styles.recState}>
          <span className={styles.doneBadge}>
            {action.kind === 'done' ? '조치 완료 기록' : '해당 없음'}
          </span>
          <span className={styles.recNote}>
            {timeFormat.format(new Date(action.at))} · {action.note}
            {action.server === 'E7' && ' · 서버 기록(경보 확인 메모)'}
          </span>
          {action.serverError && (
            <span className={styles.error}>
              서버에 남기지 못했습니다({action.serverError}). 이 화면 감사 기록에만 있습니다.
            </span>
          )}
        </div>
      )}
      {rec.type === 'inspection' && !action && mode === 'idle' && (
        <div className={styles.recActions}>
          <button type="button" className={bms.button} onClick={() => setMode('done')}>
            조치 기록
          </button>
          <button type="button" className={styles.link} onClick={() => setMode('dismiss')}>
            해당 없음
          </button>
        </div>
      )}
      {rec.type === 'inspection' && !action && mode !== 'idle' && (
        <div className={styles.noteBox}>
          <label className={styles.noteLabel}>
            {mode === 'done' ? '조치 내용 (필수)' : '해당 없음 사유 (필수)'}
            <input
              className={styles.noteInput}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                mode === 'done'
                  ? '예: 현장 계측기로 교차 확인, CT 결선 재체결'
                  : '예: 계획된 시험 중'
              }
              autoFocus
            />
          </label>
          <div className={styles.recActions}>
            <button
              type="button"
              className={bms.button}
              disabled={!note.trim() || saving}
              onClick={() => void record(mode === 'done' ? 'done' : 'dismissed')}
            >
              {saving ? '저장 중…' : '기록'}
            </button>
            <button type="button" className={styles.link} onClick={() => setMode('idle')}>
              취소
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
