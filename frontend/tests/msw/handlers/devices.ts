// 설비 · 측정값 · 가상 미터(C1~C4 · C6 · C7)와 경보 확인(E7).
import type { Schema } from '@/types/api';
import type { OpHandler } from './context';
import { clock, copy } from './examples';
import { BASE_VOLT, fail, store } from './store';

const ALARM_BIT = { pf: 3, freq: 4, thd: 6 } as const;
const alarmsOf = (bits: number): Schema<'Alarms'> => ({
  pf: ((bits >> ALARM_BIT.pf) & 1) === 1,
  freq: ((bits >> ALARM_BIT.freq) & 1) === 1,
  thd: ((bits >> ALARM_BIT.thd) & 1) === 1,
});
const bitsOf = (alarms: Schema<'Alarms'>) =>
  (alarms.pf ? 1 << ALARM_BIT.pf : 0) |
  (alarms.freq ? 1 << ALARM_BIT.freq : 0) |
  (alarms.thd ? 1 << ALARM_BIT.thd : 0);
const isInt = (v: unknown, max: number) =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;

/** C4 · C7 응답(계약 TwinState). 시험 더블의 가상 미터는 목표를 바로 반영한다 */
function twinState(): Schema<'TwinState'> {
  const alarmBits = store.alarmBits ?? bitsOf(store.alarms);
  const alarms = alarmsOf(alarmBits);
  return {
    desired: { volt: store.volt, alarms, alarmBits, rampMs: store.rampMs ?? 0 },
    reported: {
      volt: store.volt,
      alarms,
      alarmBits,
      baseVolt: BASE_VOLT,
      appliedAt: new Date().toISOString(),
    },
  };
}

/** C4 가상 미터 조작. 칸이 없거나 null이면 지금 값 유지, reset이면 기준 전압 · 비트 0 */
const updateTwin: OpHandler = ({ body, url, send }) => {
  if (body.volt != null && (Number(body.volt) < 200 || Number(body.volt) > 240))
    return fail(400, 'VALIDATION_FAILED', '전압은 200~240V입니다.', url.pathname);
  if (body.alarmBits != null && !isInt(body.alarmBits, 65535))
    return fail(400, 'VALIDATION_FAILED', 'alarmBits는 0~65535입니다.', url.pathname);
  if (body.rampMs != null && !isInt(body.rampMs, 600000))
    return fail(400, 'VALIDATION_FAILED', 'rampMs는 0~600000입니다.', url.pathname);
  store.rampMs = typeof body.rampMs === 'number' ? body.rampMs : 0;
  if (body.reset === true) {
    store.volt = BASE_VOLT;
    store.alarmBits = 0;
  } else {
    if (body.volt != null) store.volt = Number(body.volt);
    if (body.alarmBits != null) store.alarmBits = Number(body.alarmBits);
    else if (body.alarms) store.alarmBits = bitsOf(body.alarms as Schema<'Alarms'>);
  }
  store.alarms = alarmsOf(store.alarmBits ?? 0);
  return send(twinState());
};

/** C6 위치 저장 · E7 경보 확인: 설비 목록의 그 설비에 남긴다 */
const updateDevice: OpHandler = ({ op, params, body, url, send }) => {
  const device = store.devices.find((d) => d.deviceId === params.deviceId);
  if (!device) return fail(404, 'NOT_FOUND', '설비를 찾을 수 없습니다.', url.pathname);
  if (op === 'C6') {
    device.location = body as unknown as Schema<'LocationUpdate'>;
    return send({ deviceId: device.deviceId, location: device.location });
  }
  device.alarmAck = {
    by: 'usr_mock_' + store.role,
    at: clock(),
    note: typeof body.note === 'string' ? body.note : null,
  };
  return send({ deviceId: device.deviceId, alarmAck: device.alarmAck });
};

export const deviceHandlers: Record<string, OpHandler> = {
  C1: ({ scenario, send }) => send({ items: scenario === 'empty' ? [] : store.devices }),
  C2: ({ params, send }) =>
    send({
      ...copy<Schema<'Reading'>>('C2.res'),
      deviceId: String(params.deviceId),
      ts: clock(),
      volt: store.volt,
      alarms: store.alarms,
      pf: store.alarms.pf ? 0.89 : 0.95,
    }),
  C3: ({ params, send }) => {
    const history = copy<Schema<'History'>>('C3.res');
    history.deviceId = String(params.deviceId);
    history.series = Array.from({ length: 30 }, (_, i) => [
      Date.now() - (29 - i) * 1000,
      store.volt,
    ]);
    return send(history);
  },
  C4: updateTwin,
  C6: updateDevice,
  C7: ({ send }) => send(twinState()),
  E7: updateDevice,
};
