// 가상 미터 계약 응답 → 화면 모델: C4 조작 결과 · C7 지금 상태(TwinState).

import type { Schema } from '@/types/api';
import type { MeterComm } from '../api/bms';
import { formatError, known } from './check';

/** 가상 미터 통신 상태 */
const METER_COMMS = ['normal', 'no_response', 'no_data'] as const satisfies readonly MeterComm[];

/** C4 · C7 가상 미터 상태 → 화면 형식 */
export type TwinView = {
  /** 서버에 적힌 목표 전압(desired.volt) */
  desiredVolt: number;
  /** 목표 30527번 칸 값(desired.alarmBits). 모르면 alarms에서 만든 값 */
  desiredBits: number;
  /** 목표까지 걸리는 시간(ms). 모르면 0 */
  rampMs: number;
  /** 목표 통신 상태(desired.comm). 없으면 normal */
  comm: MeterComm;
  /** 가상 미터가 지금 내는 값. 아직 반영 전이면 null */
  reported: {
    volt: number;
    alarmBits: number | null;
    /** 원래(기준) 전압 — reset이 돌아가는 값 */
    baseVolt: number | null;
    appliedAt: string | null;
    /** 가상 미터가 지금 쓰는 통신 상태. 모르면 null */
    comm: MeterComm | null;
  } | null;
};

/** 경보 이름 → 30527번 칸 비트 번호 */
const TWIN_ALARM_BIT = { pf: 3, freq: 4, thd: 6 } as const;

/** 선택 칸: 없거나 null이면 null, 있으면 0 이상 정수 */
function optInt(v: number | null | undefined, what: string): number | null {
  if (v === undefined || v === null) return null;
  if (!Number.isInteger(v) || v < 0) throw formatError(`${what}는 0 이상 정수여야 합니다.`);
  return v;
}

/** C4 · C7 응답. reported는 null일 수 있다(가상 미터가 아직 반영 전) */
export function twinFromApi(twin: Schema<'TwinState'>, what = '가상 미터 조작(C4)'): TwinView {
  const { desired, reported } = twin;
  const fromAlarms = (Object.keys(TWIN_ALARM_BIT) as (keyof typeof TWIN_ALARM_BIT)[]).reduce(
    (bits, k) => (desired.alarms[k] ? bits | (1 << TWIN_ALARM_BIT[k]) : bits),
    0,
  );
  return {
    desiredVolt: desired.volt,
    desiredBits: optInt(desired.alarmBits, `${what} desired.alarmBits`) ?? fromAlarms,
    rampMs: optInt(desired.rampMs, `${what} desired.rampMs`) ?? 0,
    comm: desired.comm ?? 'normal',
    reported: reported && {
      volt: reported.volt,
      alarmBits: optInt(reported.alarmBits, `${what} reported.alarmBits`),
      baseVolt: reported.baseVolt ?? null,
      appliedAt: reported.appliedAt ?? null,
      comm: reported.comm ? known(METER_COMMS, reported.comm, `${what} reported.comm`) : null,
    },
  };
}
