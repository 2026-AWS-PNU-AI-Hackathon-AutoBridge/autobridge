export type ApiErrorKind =
  /** 요청을 보낼 수 없는 조건(예: 쓰기 요청에 Idempotency-Key 없음) — 코드 오류 */
  | 'config'
  /** 서버에 닿지 못함(네트워크 끊김 등) */
  | 'network'
  /** 서버가 오류 상태를 돌려줌 */
  | 'http'
  /** 응답이 계약과 다른 모양 */
  | 'format'
  /** 정해진 시간 안에 응답이 없음 */
  | 'timeout';

/** 계약 오류 코드 중 상태별 공통 문장(title)만으로는 이유가 드러나지 않는 것 */
const CODE_MESSAGE: Record<string, string> = {
  COMMAND_NOT_ALLOWED: '이 설비에서 허용되지 않은 명령이라 실행하지 않았습니다.',
  NOT_APPROVED: '승인되지 않은 제어 요청이라 실행할 수 없습니다.',
  DEVICE_OFFLINE: '설비 통신이 끊겨 요청을 처리할 수 없습니다.',
  REVIEW_NOT_DONE: '확인이 필요한 항목이 남아 있습니다.',
  IDEMPOTENCY_CONFLICT: '같은 요청이 다른 내용으로 이미 처리되었습니다. 다시 시도해 주세요.',
};

function statusMessage(status: number): string {
  if (status === 400) return '입력이 올바르지 않습니다.';
  if (status === 401) return '로그인이 필요합니다.';
  if (status === 403) return '이 작업을 할 권한이 없습니다.';
  if (status === 404) return '대상을 찾을 수 없습니다.';
  if (status === 409) return '그사이 내용이 바뀌었습니다. 새로 불러온 뒤 다시 시도해 주세요.';
  if (status === 429) return '요청이 많습니다. 잠시 뒤 다시 시도해 주세요.';
  if (status === 503) return '서비스를 잠시 쓸 수 없습니다. 잠시 뒤 다시 시도해 주세요.';
  if (status >= 500) return '서버 오류가 발생했습니다. 잠시 뒤 다시 시도해 주세요.';
  return '요청을 처리하지 못했습니다.';
}

type Init = {
  kind: ApiErrorKind;
  status?: number;
  /** 계약 Problem code(예: "CONFLICT", "DEVICE_OFFLINE") */
  code?: string | null;
  /** 서버가 준 사용자용 문장(Problem title) */
  title?: string | null;
  /** 개발자용 설명. 화면에는 보이지 않고 개발 빌드 콘솔에만 남는다 */
  detail?: string | null;
  requestId?: string | null;
  /** 화면 문장을 직접 정할 때(기본은 kind · status · code로 정한다) */
  message?: string;
};

/**
 * API 호출 · 응답 해석 오류. message는 화면에 그대로 보여 줄 수 있는 문장이고,
 * 원인(detail)은 개발 빌드 콘솔에만 남긴다.
 */
export class ApiError extends Error {
  readonly kind: ApiErrorKind;
  /** HTTP 상태. 서버에 닿지 못했으면 0 */
  readonly status: number;
  readonly code: string | null;
  readonly title: string | null;
  readonly detail: string | null;
  /** 문의할 때 쓰는 요청 ID */
  readonly requestId: string | null;

  constructor(init: Init) {
    super(userMessage(init));
    this.name = 'ApiError';
    this.kind = init.kind;
    this.status = init.status ?? 0;
    this.code = init.code ?? null;
    this.title = init.title ?? null;
    this.detail = init.detail ?? null;
    this.requestId = init.requestId ?? null;
    if (import.meta.env.DEV && init.kind !== 'http') console.error('[api]', this.message, init);
  }
}

function userMessage(init: Init): string {
  if (init.message) return init.message;
  switch (init.kind) {
    case 'network':
      return '서버에 연결하지 못했습니다. 네트워크를 확인하고 잠시 뒤 다시 시도해 주세요.';
    case 'timeout':
      return '서버 응답이 늦어지고 있습니다. 잠시 뒤 다시 시도해 주세요.';
    case 'format':
      return '서버 응답을 읽지 못했습니다. 잠시 뒤 다시 시도해 주세요.';
    case 'config':
      return '요청을 보내지 못했습니다.';
    case 'http':
      return (
        (init.code && CODE_MESSAGE[init.code]) || init.title || statusMessage(init.status ?? 0)
      );
  }
}

/** 화면에 보여 줄 문장 */
export function describeApiError(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return '알 수 없는 오류가 발생했습니다.';
}

/** 다시 시도해 풀릴 수 있는 오류인지(네트워크 · 시간 초과 · 5xx). 그 밖의 예외도 한 번은 다시 본다 */
export function isTransient(error: unknown): boolean {
  if (!(error instanceof ApiError)) return true;
  return error.kind === 'network' || error.kind === 'timeout' || error.status >= 500;
}

/**
 * 다시 물어도 같은 답일 오류인지: 응답 형식 오류 · 설정 오류, 그리고 408 · 429를 뺀 4xx.
 * 작업 진행을 주기적으로 볼 때, 이런 오류면 더 기다리지 않고 실패로 끝내 이유를 보인다.
 */
export function isPermanentError(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.kind === 'format' || error.kind === 'config') return true;
  return (
    error.kind === 'http' &&
    error.status >= 400 &&
    error.status < 500 &&
    error.status !== 408 &&
    error.status !== 429
  );
}
