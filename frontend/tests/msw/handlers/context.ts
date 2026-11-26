// 계약 연산 하나를 처리하는 함수의 모양. router.ts가 공통 검사(로그인 · 역할 · 멱등 키)를 마친 뒤 부른다.
import type { PathParams } from 'msw';
import type { RecordJob } from './store';

export type Ctx = {
  /** 계약 연산 ID(A1 · B3 · C2 …) */
  op: string;
  request: Request;
  params: PathParams;
  url: URL;
  /** 요청 본문(GET이면 빈 객체) */
  body: Record<string, unknown>;
  /** X-Mock-Scenario 헤더 또는 ?scenario= (ok · slow · error · empty) */
  scenario: string;
  /** 경로의 jobId로 찾은 작업. 작업이 필요한 연산(A5 · A6 · B1~B4)은 없으면 router가 404로 끝낸다 */
  rec: RecordJob;
  /** 응답을 보내고 멱등 키가 있으면 같은 응답을 기억한다 */
  send: (data: unknown, status?: number) => Response;
};

export type OpHandler = (ctx: Ctx) => Response | Promise<Response>;
