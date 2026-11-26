// 검토 · 승인(B1 근거 · B2 검토 · B3 승인 · B4 산출물).
import type { Job, Schema } from '@/types/api';
import type { OpHandler } from './context';
import { copy } from './examples';
import { pointReading } from './points';
import { fail, store } from './store';

const BACNET_UNITS: Record<string, string> = {
  kW: 'kilowatts',
  kWh: 'kilowatt-hours',
  W: 'watts',
  Wh: 'watt-hours',
};

/** B1 근거: 원문 · 쪽 그림 · 판독 결과 */
const evidence: OpHandler = ({ rec, params, request, url, send }) => {
  const p = rec.job.points?.find((p) => p.pointId === params.pointId);
  if (!p) return fail(404, 'NOT_FOUND', '포인트가 없습니다.', url.pathname);
  return send({
    pointId: p.pointId,
    ...p.evidence,
    pageImageUrl: new URL('/manual-page.svg', request.url).href,
    aiRead: pointReading[p.pointId] ?? p.labelKo,
    codeRead: `${p.source.register} → ${p.source.address}`,
    textractRead: null,
  });
};

/** B2 검토: 확인 필요 항목만. edit면 단위 · 두 칸 순서 · 배율을 바꾸고 프로파일 판을 올린다 */
const review: OpHandler = ({ rec, body, url, send }) => {
  const p = rec.job.points?.find((p) => p.pointId === body.pointId);
  if (rec.job.status !== 'review' || !p || p.confidence !== 'review')
    return fail(409, 'CONFLICT', '확인 필요한 항목만 검토할 수 있습니다.', url.pathname);
  if (body.decision === 'edit') {
    const c = body.changes as Schema<'ReviewChanges'>;
    if (!c || (c.scale !== null && (!Number.isFinite(c.scale) || c.scale! <= 0)))
      return fail(400, 'VALIDATION_FAILED', '배율은 0보다 큰 숫자여야 합니다.', url.pathname);
    if (c.unit !== null) {
      p.unit = c.unit;
      if (p.bacnet) p.bacnet.units = BACNET_UNITS[c.unit] ?? c.unit;
    }
    if (c.wordOrder) p.source.wordOrder = c.wordOrder;
    if (c.scale !== null)
      p.transform.expr =
        p.pointId === 'energy_active_import'
          ? `(raw + giga * 1e9) * ${c.scale}`
          : `raw * ${c.scale}`;
    p.reviewStatus = 'edited';
    rec.version++;
  } else p.reviewStatus = 'ok';
  rec.job.reviewLeft = rec.job.points!.filter(
    (p) => p.confidence === 'review' && p.reviewStatus === 'pending',
  ).length;
  return send({ reviewLeft: rec.job.reviewLeft });
};

/** B3 최종 승인(관리자 전용 — router가 먼저 막는다): 남은 항목이 없어야 하고, 설비 목록(C1)에 새 설비를 더한다 */
const approve: OpHandler = ({ rec, body, url, send }) => {
  if (rec.job.reviewLeft)
    return fail(409, 'REVIEW_NOT_DONE', '확인 필요한 항목이 남아 있습니다.', url.pathname);
  if (rec.job.status !== 'review')
    return fail(409, 'CONFLICT', '검토 대기 작업만 승인할 수 있습니다.', url.pathname);
  const id = 'dev_mock_' + crypto.randomUUID();
  rec.job.status = 'approved';
  rec.job.device!.deviceId = id;
  // 현장 확인 체크리스트는 작업에 남아 A5 siteChecks로 보인다
  rec.job.siteChecks = Array.isArray(body.siteChecks)
    ? (body.siteChecks as NonNullable<Job['siteChecks']>)
    : null;
  const device = {
    ...copy<Schema<'DeviceList'>>('C1.res').items[0],
    deviceId: id,
    name: rec.input.device.name,
    floor: rec.input.device.floor,
    site: rec.input.device.site,
    profileVersion: rec.version,
    // 요청에 적은 제조사 · 모델(없으면 예시 값 그대로)
    ...(rec.input.device.vendor ? { vendor: rec.input.device.vendor } : {}),
    ...(rec.input.device.model ? { model: rec.input.device.model } : {}),
    location: null,
    alarmAck: null,
  };
  store.devices.push(device);
  return send({ deviceId: id, profileId: device.profileId, profileVersion: rec.version });
};

/** B4 산출물 목록: 승인 뒤에만. 파일 주소는 시험 더블(/__mock/artifact/…) */
const artifacts: OpHandler = ({ rec, params, request, url, send }) => {
  if (!['approved', 'done'].includes(rec.job.status))
    return fail(409, 'NOT_APPROVED', '최종 승인 후 다운로드할 수 있습니다.', url.pathname);
  const names = [
    'profile.json',
    'points.csv',
    'bacnet_objects.csv',
    `연동설정서_${rec.job.device?.name ?? 'device'}.pdf`,
  ];
  return send({
    items: copy<Schema<'ArtifactList'>>('B4.res').items.map((x, i) => ({
      ...x,
      fileName: names[i],
      url: new URL(
        '/__mock/artifact/' + params.jobId + '/' + encodeURIComponent(names[i]),
        request.url,
      ).href,
    })),
  });
};

export const reviewHandlers: Record<string, OpHandler> = {
  B1: evidence,
  B2: review,
  B3: approve,
  B4: artifacts,
};
