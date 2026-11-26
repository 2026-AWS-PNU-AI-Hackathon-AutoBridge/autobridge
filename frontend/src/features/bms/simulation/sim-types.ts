// 가상 미터 시연 타입. 계약 기준:
// - C4 PUT /api/v1/twin/{id}: volt · alarmBits · rampMs · reset · comm → TwinState
// - C5 POST /api/v1/devices/{id}/faults: type → 새 시험 jobId (활성 프로파일은 바꾸지 않음)

import type { FaultType, MeterComm } from '@/features/bms/api/bms';

export type { FaultType, MeterComm };

/** C4로 가상 미터에 적용한 설정 (설비당 하나) */
export type Injection = {
  deviceId: string;
  deviceName: string;
  /** 적용 시각(epoch ms) */
  startAt: number;
  /** 전압 설정. 램프는 서버 가상 미터가 rampMs 동안 서서히 바꾼다 */
  volt: { fromV: number; targetV: number; rampMs: number } | null;
  /** 켜 둔 알람 비트 (0~15) */
  alarms: number[];
  /** 통신 고장(계약 comm). normal = 없음 */
  comm: MeterComm;
  /** 사람이 읽는 요약 */
  summary: string;
};

/** C5 고장 주입 시험 작업 */
export type FaultJob = {
  jobId: string;
  deviceId: string;
  deviceName: string;
  type: FaultType;
  startedAt: number;
  finishedAt: number | null;
  /** RUNNING → DETECTED(독립 시험이 매핑 오류를 잡음 = 시험 불합격) | MISSED | UNKNOWN(작업 오류로 확인 불가) */
  status: 'RUNNING' | 'DETECTED' | 'MISSED' | 'UNKNOWN';
  resultText: string | null;
};

export type SimLogEntry = {
  id: number;
  at: number;
  deviceId: string;
  text: string;
  type: 'inject' | 'clear' | 'fault';
};

export type SimState = {
  injections: ReadonlyMap<string, Injection>;
  jobs: readonly FaultJob[];
  log: readonly SimLogEntry[];
};

/** C5 고장 종류 설명. 계약에 정의가 없어 이름에서 풀어 쓴 설명이다 */
export const FAULT_LABEL: Record<FaultType, { name: string; desc: string }> = {
  WORD_ORDER: { name: '워드 순서', desc: '32비트 값의 상·하위 워드 순서를 바꿔 읽는 오류' },
  ADDRESS_SHIFT: { name: '주소 밀림', desc: '레지스터 주소를 한 칸 어긋나게 읽는 오류' },
  SCALE: { name: '배율', desc: '값에 잘못된 배율(스케일)을 적용하는 오류' },
  GIGA_MISSING: { name: '기가 단위 누락', desc: '전력량 등의 큰 단위 자리를 빠뜨리는 오류' },
  DATA_TYPE: { name: '자료형', desc: '자료형(부호·정수·실수)을 잘못 해석하는 오류' },
};

export const FAULT_TYPES = Object.keys(FAULT_LABEL) as FaultType[];

/** 예외 시험(C4 comm) — 가상 미터에 거는 통신 고장 */
export const COMM_LABEL: Record<MeterComm, { name: string; desc: string }> = {
  normal: { name: '정상', desc: '가상 미터가 정상으로 답함' },
  no_response: {
    name: '네트워크 오류',
    desc: '가상 미터가 Modbus 요청에 늦게 답해(3초) 게이트웨이가 값을 읽지 못함 → 통신 끊김',
  },
  no_data: {
    name: '빈 데이터',
    desc: '가상 미터가 답은 하지만 측정 칸을 모두 0으로 보냄 → 값 이상',
  },
};

export const COMM_MODES = Object.keys(COMM_LABEL) as MeterComm[];
