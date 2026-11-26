import type { Schema } from '@/types/api';

type ChatResult = Schema<'ChatResult'>;

/**
 * E1 대화 작업의 결과(A5 result). 계약은 칸 정의가 없는 객체라 그리기 전에 모양을 확인한다.
 * answer가 문자열이 아니면 null. 근거(evidence)는 page · text가 맞는 것만 남긴다.
 */
export function parseChatResult(value: unknown): ChatResult | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.answer !== 'string') return null;
  const evidence = Array.isArray(v.evidence)
    ? v.evidence.filter(
        (e): e is ChatResult['evidence'][number] =>
          typeof e === 'object' &&
          e !== null &&
          typeof (e as { page?: unknown }).page === 'number' &&
          typeof (e as { text?: unknown }).text === 'string',
      )
    : [];
  return {
    answer: v.answer,
    evidence,
    agent: typeof v.agent === 'string' ? v.agent : '',
    createdRequestId: typeof v.createdRequestId === 'string' ? v.createdRequestId : null,
  };
}

/** 다시 보내도 같은 결과일 가능성이 큰 AI 서비스 쪽 문제(연결 · 권한 · 한도 · 시간 초과) */
const SERVICE_ERROR =
  /bedrock|throttl|unavailable|timeout|timed ?out|credential|token|access ?denied|service|quota|limit/i;

/**
 * 대화 작업이 답 없이 끝났을 때 보일 문장. 작업 오류 코드(A5 error.code)가 있으면 함께 보이고,
 * AI 서비스 문제면 바로 다시 보내지 말고 잠시 뒤 다시 하라고 알린다.
 */
export function chatFailureText(result: unknown, error: unknown): string {
  if (result != null) return '답변 형식을 읽지 못했습니다. 질문을 다시 보내 주세요.';
  const code =
    typeof error === 'object' &&
    error !== null &&
    typeof (error as { code?: unknown }).code === 'string'
      ? (error as { code: string }).code
      : null;
  if (!code) return '답변을 완료하지 못했습니다. 질문을 다시 보내 주세요.';
  if (SERVICE_ERROR.test(code))
    return `AI 서비스에 연결하지 못해 답변을 완료하지 못했습니다(오류 코드 ${code}). 바로 다시 보내도 같은 결과일 수 있으니 잠시 뒤 다시 질문해 주세요.`;
  return `답변을 완료하지 못했습니다(오류 코드 ${code}). 질문을 다시 보내 주세요.`;
}
