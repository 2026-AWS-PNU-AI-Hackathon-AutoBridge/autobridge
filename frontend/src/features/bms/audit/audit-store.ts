// 화면 감사 기록(이 탭의 메모리): 이 화면에서 한 조작. 서버 감사 기록은 E3 audit[]이고 화면은 둘을 합쳐 보인다.
// 행위자는 로그인한 사용자(G1)다. 서버에 남는 기록이 아니므로 새로고침하면 사라진다.

export type AuditCategory = '진단' | '제어' | '조치' | '시험' | '시연 주입' | '경보';

export type AuditEntry = {
  /** 화면 기록은 번호, 서버 기록(E3 audit)은 "srv:요청:순번" */
  id: number | string;
  at: number;
  category: AuditCategory;
  action: string;
  target: string;
  detail: string;
  result: '성공' | '실패';
  actor: string;
  /** server = 서버 감사 기록(E3 audit[]). 없으면 이 브라우저의 화면 기록 */
  source?: 'server';
};

/** 로그인 정보를 아직 받지 못했을 때의 행위자 */
export const UNKNOWN_ACTOR = '확인 중인 사용자';
const MAX = 500;

let entries: readonly AuditEntry[] = [];
let seq = 0;
let actor = UNKNOWN_ACTOR;
const listeners = new Set<() => void>();

export const auditStore = {
  getEntries(): readonly AuditEntry[] {
    return entries;
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** 이후 기록의 행위자(로그인한 사용자 이름 · 이메일) */
  setActor(name: string | null) {
    actor = name || UNKNOWN_ACTOR;
  },
  reset() {
    entries = [];
    seq = 0;
    actor = UNKNOWN_ACTOR;
    listeners.forEach((l) => l());
  },
  record(
    entry: Omit<AuditEntry, 'id' | 'actor' | 'at' | 'result'> & {
      at?: number;
      result?: AuditEntry['result'];
      actor?: string;
    },
  ) {
    seq += 1;
    const next: AuditEntry = {
      id: seq,
      at: entry.at ?? Date.now(),
      result: entry.result ?? '성공',
      actor: entry.actor ?? actor,
      category: entry.category,
      action: entry.action,
      target: entry.target,
      detail: entry.detail,
    };
    entries = [next, ...entries].slice(0, MAX);
    listeners.forEach((l) => l());
  },
};

/** CSV 내보내기용 문자열 */
export function auditToCsv(list: readonly AuditEntry[]): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  const head = ['시각', '분류', '동작', '대상', '내용', '결과', '행위자', '출처']
    .map(esc)
    .join(',');
  // 출처: 서버 감사 기록(E3 audit[] — 승인 메모 · 거절 사유 포함) 또는 이 브라우저의 화면 기록
  const rows = list.map((e) =>
    [
      new Date(e.at).toISOString(),
      e.category,
      e.action,
      e.target,
      e.detail,
      e.result,
      e.actor,
      e.source === 'server' ? '서버' : '이 화면',
    ]
      .map(esc)
      .join(','),
  );
  return '﻿' + [head, ...rows].join('\r\n');
}
