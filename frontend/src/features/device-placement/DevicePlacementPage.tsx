import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  clearDevicePlacement,
  readDevicePlacement,
  writeBmsPlacement,
  writeDevicePlacement,
  type DevicePlacementDraft,
} from '@/shared/lib/devicePlacement';
import { client, queryKeys, request, writeHeaders } from '@/shared/api/client';
import { useDevices, useJob } from '@/shared/api/queries';
import { ErrorBox, Loading, Shell } from '@/shared/ui';
import { PlacementPlan } from './components/PlacementPlan';
import { PlacementSummary } from './components/PlacementSummary';
import { PLACEMENT_POLL_MS, placementConnection, placementMetrics } from './placementReading';
import { summarizePoints } from './pointSummary';
import styles from './DevicePlacementPage.module.css';

/** 승인된 연동 작업(A5)의 설비로 만든 위치 초안. 아직 승인 전이거나 설비가 없으면 null */
function draftFromJob(
  jobId: string,
  job: ReturnType<typeof useJob>['data'],
): DevicePlacementDraft | null {
  const device = job?.device;
  if (!job || job.status !== 'approved' || !device?.deviceId) return null;
  return {
    jobId,
    deviceId: device.deviceId,
    deviceName: device.name,
    floor: device.floor,
    pointLabels: job.points?.map((item) => item.labelKo) ?? [],
    x: null,
    y: null,
  };
}

/** B3 승인 결과의 deviceId로 최신 값(C2)을 2초마다 받는다. 값이 없으면 "수신 대기" */
function usePlacementReading(deviceId: string) {
  return useQuery({
    queryKey: queryKeys.reading(deviceId),
    queryFn: ({ signal }) =>
      request(
        (s) =>
          client.GET('/v1/devices/{deviceId}/points', {
            params: { path: { deviceId } },
            signal: s,
          }),
        { signal },
      ),
    enabled: !!deviceId,
    staleTime: 0,
    refetchInterval: PLACEMENT_POLL_MS,
  });
}

/** 위치 저장: C6로 서버에 저장(0~100 → 0~1 비율). 실패하면 오류를 던진다 */
function saveLocation({ deviceId, floor, x, y }: DevicePlacementDraft) {
  return request((signal) =>
    client.PUT('/v1/devices/{deviceId}/location', {
      params: { path: { deviceId }, header: writeHeaders() },
      headers: { 'Idempotency-Key': crypto.randomUUID() },
      body: { floor, x: (x ?? 0) / 100, y: (y ?? 0) / 100 },
      signal,
    }),
  );
}

/** 연동 완료 · 위치 지정(/jobs/:jobId/complete): 도면에 설비 핀을 놓고 확정하면 BMS 현황으로 간다 */
export default function DevicePlacementPage() {
  const { jobId = '' } = useParams();
  const navigate = useNavigate();
  const [saved, setDraft] = useState<DevicePlacementDraft | null>(() => readDevicePlacement(jobId));
  // 승인한 그 브라우저가 아니면(새 탭 · 다른 사람) 위치 초안이 없다 — 승인된 작업(A5)의 설비로 시작한다.
  // 초안이 있어도 포인트를 읽기 · 쓰기로 나누려고 작업 포인트를 받는다
  const job = useJob(jobId, true);
  const draft = saved ?? draftFromJob(jobId, job.data);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<unknown>(null);
  const reading = usePlacementReading(draft?.deviceId ?? '');
  // 연결 상태(수신 중 · 통신 끊김 · 경보)는 C1 설비 상태가 알린다. C2는 값과 값 판정만 준다
  const devices = useDevices();
  const deviceStatus =
    devices.data?.items.find((d) => d.deviceId === draft?.deviceId)?.status ?? null;

  function select(x: number, y: number) {
    if (!draft) return;
    const next = { ...draft, x: Math.round(x), y: Math.round(y) };
    writeDevicePlacement(next);
    setDraft(next);
  }

  /** 위치 확정: 서버에 저장한 뒤 BMS 현황으로 간다. 실패하면 오류를 보이고 머문다 */
  async function finish() {
    if (!draft || draft.x === null || draft.y === null || saving) return;
    setSaving(true);
    setSaveError(null);
    try {
      await saveLocation(draft);
    } catch (error) {
      setSaveError(error);
      setSaving(false);
      return;
    }
    const params = new URLSearchParams({
      device: draft.deviceId,
      floor: draft.floor,
      x: String(draft.x),
      y: String(draft.y),
      new: '1',
    });
    writeBmsPlacement(draft);
    clearDevicePlacement(jobId);
    navigate(`/bms?${params.toString()}`);
  }

  if (!draft) {
    if (job.isPending && !job.isError) return <Loading />;
    return (
      <Shell title="연동 완료">
        <ErrorBox error="완료된 설비 정보를 찾지 못했습니다. 검토 · 승인 화면에서 다시 확인해 주세요." />
      </Shell>
    );
  }

  const selected = draft.x !== null && draft.y !== null;
  return (
    <Shell title="연동 완료">
      <div className={styles.page} data-selected={selected || undefined}>
        <div className={styles.complete}>
          <div>
            <span>연동 완료</span>
            <strong>
              {draft.floor} · {draft.deviceName}
            </strong>
          </div>
        </div>
        <div className={styles.layout}>
          <PlacementPlan draft={draft} onSelect={select} />
          <PlacementSummary
            deviceName={draft.deviceName}
            selected={selected}
            metrics={placementMetrics(reading.data, deviceStatus)}
            connection={placementConnection(reading.data, reading.error, deviceStatus)}
            points={summarizePoints(job.data?.points, draft.pointLabels)}
            saving={saving}
            saveError={saveError}
            onFinish={() => void finish()}
          />
        </div>
      </div>
    </Shell>
  );
}
