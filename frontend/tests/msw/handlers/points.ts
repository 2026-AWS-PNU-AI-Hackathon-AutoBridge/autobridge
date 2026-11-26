// 연동 작업의 포인트 시연 데이터(팀 AI 정답표 gold_gimac1000.csv의 1쪽 항목)와 판독 문구.
import type { Job, Point } from '@/types/api';
import { copy } from './examples';

/** B1 근거의 AI 판독 문구 */
export const pointReading: Record<string, string> = {
  volt_avg: '평균 전압 · FC04 float32 · V',
  curr_avg: '평균 전류 · 상별 전류와 구분 · A',
  power_active_total: '유효전력 · 원시값 × 0.001 → kW',
  energy_active_import: '순방향 유효전력량 + 30531 Giga 카운터 → kWh',
  pf_total: '역률 · 변환 없이 읽기',
  freq: '주파수 · FC04 float32 · Hz',
};
export function makePoints(): Point[] {
  const base = copy<Job>('A5.res').points![0];
  // 팀 AI 정답표 gold_gimac1000.csv의 1쪽 항목을 시연 데이터에 반영한다.
  return [
    {
      id: 'volt_avg',
      label: '평균 전압',
      unit: 'V',
      address: 0,
      row: 20,
      reason:
        '30001(주소 0)은 평균 전압(V)입니다. FC04 입력 레지스터 2개를 float32로 읽어 평균 전압 요청에 매핑합니다.',
    },
    {
      id: 'curr_avg',
      label: '평균 전류',
      unit: 'A',
      address: 2,
      row: 21,
      reason:
        '30003(주소 2)은 평균 전류(A)입니다. A·B·C상 개별 전류와 구분되는 평균값이므로 이 포인트에 매핑합니다.',
    },
    {
      id: 'power_active_total',
      label: '순시 유효전력',
      unit: 'kW',
      address: 24,
      row: 32,
      reason:
        '30025(주소 24)는 유효전력입니다. float32 원시값에 0.001을 곱해 kW로 변환하므로 순시 유효전력에 매핑합니다.',
    },
    {
      id: 'energy_active_import',
      label: '누적 전력량',
      unit: 'kWh',
      address: 32,
      row: 36,
      reason: '',
    },
    {
      id: 'pf_total',
      label: '역률',
      unit: 'PF',
      address: 22,
      row: 31,
      reason:
        '30023(주소 22)은 역률(PF)입니다. 유효전력 레지스터와 별도인 역률 값을 그대로 읽어 매핑합니다.',
    },
    {
      id: 'freq',
      label: '주파수',
      unit: 'Hz',
      address: 30,
      row: 35,
      reason:
        '30031(주소 30)은 주파수(Hz)입니다. FC04의 float32 값을 읽어 주파수 포인트에 매핑합니다.',
    },
  ].map(({ id, label, unit, address, row, reason }, i) => ({
    ...structuredClone(base),
    pointId: id,
    labelKo: label,
    unit,
    kind: i < 4 ? 'requested' : 'recommended',
    confidence: i === 2 || i === 3 ? 'review' : 'high',
    reviewStatus: 'pending',
    source: { ...base.source, address, register: 30001 + address },
    transform: {
      expr: i === 3 ? '(raw + giga * 1e9) * 0.001' : i === 2 ? 'raw * 0.001' : 'raw',
      // 계약은 모든 포인트에 inputs.giga를 필수로 둔다. 식이 giga를 쓰는 것은 누적 전력량뿐.
      inputs: structuredClone(base.transform.inputs),
    },
    bacnet: { objectType: 'analog-input', instance: i + 1, units: unit },
    evidence:
      i === 3
        ? base.evidence
        : {
            page: 1,
            row,
            text: reason,
          },
  }));
}
