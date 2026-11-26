import { isTerminalJob } from './status';

/** 더 진행되지 않는 작업 상태(검토 대기 포함)인지. 이 상태면 진행 조회를 멈춘다 */
export function isTerminal(status: string) {
  return isTerminalJob(status);
}

/** 작업 실패 정보(A5 error, 계약상 모양 없는 객체)에서 사용자에게 보일 제목을 꺼낸다 */
export function jobErrorTitle(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null;
  const title = (error as { title?: unknown }).title;
  return typeof title === 'string' && title ? title : null;
}
