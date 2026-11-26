// 설비 등록부(F1 목록 · F2 상세 · F3 장치 자동 인식 · F4 이 프로파일로 연결).
import type { Schema } from '@/types/api';
import type { OpHandler } from './context';
import { copy } from './examples';
import { makePoints } from './points';
import { fail, store } from './store';

/** F2 프로파일 상세. ?version=이면 그 판의 포인트 목록(없는 판이면 404) */
const profile: OpHandler = ({ params, url, send }) => {
  const detail = copy<Schema<'ProfileDetail'>>('F2.res');
  detail.profileId = String(params.profileId);
  const asked = url.searchParams.get('version');
  if (asked !== null) {
    const v = detail.versions.find((x) => x.version === Number(asked));
    if (!v) return fail(404, 'NOT_FOUND', '그 버전이 없습니다.', url.pathname);
    detail.selectedVersion = v.version;
    detail.points = makePoints().map((p) => ({
      pointId: p.pointId,
      labelKo: p.labelKo,
      unit: p.unit,
      access: 'read',
      source: {
        fc: p.source.fc,
        register: p.source.register,
        address: p.source.address,
        count: p.source.count,
        type: p.source.type,
      },
      evidence: p.evidence,
    }));
  }
  return send(detail);
};

/** F4 이 프로파일로 연결(관리자 전용 — router가 먼저 막는다) → 설비 목록에 더한다 */
const connect: OpHandler = ({ body, url, send }) => {
  const input = body as unknown as Schema<'DeviceCreate'>;
  if (!input.name?.trim() || !input.connection?.host)
    return fail(400, 'VALIDATION_FAILED', '설비 이름과 접속 정보를 확인해 주세요.', url.pathname);
  const id = 'dev_mock_' + crypto.randomUUID();
  store.devices.push({
    ...copy<Schema<'DeviceList'>>('C1.res').items[0],
    deviceId: id,
    name: input.name,
    floor: input.floor,
    profileId: input.profileId,
  });
  return send({ deviceId: id, quickTest: { passed: 24, total: 24 } }, 201);
};

export const registryHandlers: Record<string, OpHandler> = {
  F1: ({ scenario, send }) => send(scenario === 'empty' ? { items: [] } : copy('F1.res')),
  F2: profile,
  F3: ({ send }) => send(copy('F3.res')),
  F4: connect,
};
