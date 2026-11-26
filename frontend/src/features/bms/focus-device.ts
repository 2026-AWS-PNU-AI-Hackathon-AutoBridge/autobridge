// 설비 링크(/bms?device=…&floor=…)로 들어왔을 때 무엇을 열지 정한다.

import type { DeviceSummary } from './types';

export type FocusWant = { deviceId: string; floorId: string; floorOpened: boolean };

type FocusStep =
  /** 설비 목록(C1)에 있다: 그 층을 열고 설비 상세로 */
  | { kind: 'detail'; deviceId: string; floorId: string }
  /** 아직 없다(방금 등록): 링크의 층만 먼저 연다. 다음 C1 갱신 때 다시 본다 */
  | { kind: 'floor'; floorId: string }
  /** 할 일 없음(이미 층을 열었고 아직 C1에 없음) */
  | { kind: 'wait' };

export function focusStep(devices: readonly DeviceSummary[], want: FocusWant): FocusStep {
  const found = devices.find((d) => d.id === want.deviceId);
  if (found) return { kind: 'detail', deviceId: found.id, floorId: found.floorId };
  if (!want.floorOpened && want.floorId) return { kind: 'floor', floorId: want.floorId };
  return { kind: 'wait' };
}
