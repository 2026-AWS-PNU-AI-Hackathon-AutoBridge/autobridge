// 단위 · 계약 시험용 MSW 시험 더블의 입구 — 제품 코드(src/)는 이 파일을 쓰지 않는다.
// 리소스별 처리는 handlers/ 폴더에 있다:
//   router.ts(계약 경로 → 공통 규칙 → 리소스) · jobs.ts(A1~A7 · C5 · E1 · E6) · review.ts(B1~B4)
//   devices.ts(C1~C4 · C6 · C7 · E7) · ops.ts(D1 · D2 · E2~E5) · registry.ts(F1~F4)
//   files.ts(업로드 · 산출물 · 로그인 주소) · store.ts(상태 · 오류 응답) · points.ts · examples.ts
import { fileHandlers } from './handlers/files';
import { opHandlers } from './handlers/router';

export { operations } from './handlers/router';
export { makePoints } from './handlers/points';
export { sample } from './handlers/examples';
export { problem, resetMock, setRole as setMockRole, store as mockStore } from './handlers/store';

export const handlers = [...opHandlers, ...fileHandlers];
