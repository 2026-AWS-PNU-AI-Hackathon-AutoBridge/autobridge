import type { ControlCommand, ControlRequest, ControlRequestStatus } from './control-types';

export function commandLabel(command: ControlCommand): string {
  return command.name;
}

export const REQUEST_STATUS_LABEL: Record<ControlRequestStatus, string> = {
  pending: '승인 대기',
  approved: '승인됨',
  rejected: '거절됨',
  expired: '만료됨',
  closed: '목록에서 빠짐',
};

/** 승인된 제안의 실행 상태(서버 status: approved · executing → 대기, done · failed) */
export const EXECUTION_NOTE: Record<ControlRequest['execution'], string> = {
  'not-connected': '실행 대기',
  queued: '서버가 장비에 쓰는 중',
  done: '쓰기 · 다시 읽기 확인 완료',
  failed: '서버가 실행 실패를 알렸습니다',
};
