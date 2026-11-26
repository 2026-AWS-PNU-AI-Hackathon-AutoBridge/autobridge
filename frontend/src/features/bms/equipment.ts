import type { DeviceKind, DeviceSummary } from './types';

// 설비 "종류" 아이콘(화면 표현용). 설비 "상태"(정상·경보·통신 끊김·값 이상)와는 따로 그린다.
// API 계약(C1)에는 이런 필드가 없으므로 데이터 형식은 바꾸지 않고 화면에서만 정한다.
// - 전력미터 → 전기
// - 펌프 · UPS · 발전기 아이콘은 계약에 설비 세부 종류가 생기면 쓴다 — 그때 이 파일의 equipmentOf만 바꾼다.

export type Equipment = 'electric' | 'pump' | 'battery' | 'generator';

export const EQUIPMENT_LABEL: Record<Equipment, string> = {
  electric: '전기 설비',
  pump: '펌프',
  battery: 'UPS·배터리',
  generator: '발전기',
};

/** 설비 종류(계약) → 그림 종류 */
const EQUIPMENT_OF_KIND: Record<DeviceKind, Equipment> = { 'power-meter': 'electric' };

export function equipmentOf(device: Pick<DeviceSummary, 'id' | 'kind'>): Equipment {
  return EQUIPMENT_OF_KIND[device.kind];
}
