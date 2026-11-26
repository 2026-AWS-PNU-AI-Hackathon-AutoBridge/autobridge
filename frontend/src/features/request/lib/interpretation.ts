import type { JobCreate, Schema } from '@/types/api';

export type Candidate = NonNullable<Schema<'Interpretation'>['candidatePoints']>[number];

/** 요청을 해석하기 전에 보여 줄 기본 칩(해석 뒤에는 A2 candidatePoints 전체로 바뀐다) */
export const BASE_CHOICES: Candidate[] = [
  { pointId: 'volt_avg', labelKo: '평균 전압', unit: 'V', recommended: false },
  { pointId: 'curr_avg', labelKo: '평균 전류', unit: 'A', recommended: false },
  { pointId: 'power_active_total', labelKo: '순시 유효전력', unit: 'kW', recommended: false },
  { pointId: 'energy_active_import', labelKo: '누적 전력량', unit: 'kWh', recommended: false },
  { pointId: 'pf_total', labelKo: '역률', unit: null, recommended: false },
  { pointId: 'freq', labelKo: '주파수', unit: 'Hz', recommended: false },
];

/** 전압 종류 되묻기(전압 포인트를 켰을 때만 의미가 있다) */
export const VOLT_KIND_QUESTION = 'q_volt_kind';

export const isVoltage = (id: string) => /^volt(?:age)?(?:_|$)/i.test(id);

/** A2 후보 포인트 전체. candidatePoints가 없으면 wanted · recommended로 만든다 */
export function candidatesOf(result: Schema<'Interpretation'>): Candidate[] {
  if (result.candidatePoints?.length) return result.candidatePoints;
  return [...result.wanted, ...result.recommended].map((p) => ({ ...p, recommended: true }));
}

/** A2 되묻기 질문 전체(questions, 없으면 question 하나) */
export function questionsOf(result: Schema<'Interpretation'>): Schema<'Question'>[] {
  if (result.questions?.length) return result.questions;
  return result.question ? [result.question] : [];
}

/** 기존 BMS 연결 방식(targetBms)별로 만들어질 결과 */
export function outputLabel(target: JobCreate['targetBms']): string {
  return target === 'a'
    ? '설정 프로파일'
    : target === 'b'
      ? 'BACnet 게이트웨이 매핑'
      : target === 'c'
        ? 'REST 연동 프로그램'
        : '연결 방식 확인 필요';
}
