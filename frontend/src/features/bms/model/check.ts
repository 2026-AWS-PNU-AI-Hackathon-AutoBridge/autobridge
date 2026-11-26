// 계약 응답 → 화면 모델 변환이 함께 쓰는 검사.
// 응답의 모양(칸 이름 · 숫자 · 배열)은 생성 타입(src/types/schema.d.ts)이 정하고 backend 계약 시험이 지킨다.
// 여기서는 생성 타입이 string으로만 아는 칸(상태 · 종류 같은 정해진 값)과 값의 범위만 확인한다.
// 모르는 값을 만나면 값을 지어내지 않고 형식 오류(ApiError kind 'format')로 멈춘다 — 화면은 오류를 보여 준다.

import { ApiError } from '@/shared/api/errors';
import { oneOf } from '@/shared/lib/status';

export function formatError(detail: string): ApiError {
  return new ApiError({ kind: 'format', detail });
}

/** 정해진 값 중 하나인지 확인한다. 모르는 값이면 형식 오류 */
export function known<T extends string>(values: readonly T[], value: string, what: string): T {
  if (oneOf(values, value)) return value;
  throw formatError(`${what} 값 "${value}"을(를) 알 수 없습니다.`);
}

/** 날짜 · 시각 글을 epoch ms로. 읽을 수 없으면 형식 오류 */
export function epochMs(value: string, what: string): number {
  const at = Date.parse(value);
  if (!Number.isFinite(at)) throw formatError(`${what} 시각 "${value}"을(를) 읽을 수 없습니다.`);
  return at;
}
