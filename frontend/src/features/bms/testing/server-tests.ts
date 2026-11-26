// 서버 시험 결과 화면 모델 (계약 D1 · D2). 변환은 model/tests.ts가, 조회는 api/queries.ts가 한다.

/** D1 작업별 시험 보고서 한 줄(계약 reports) */
export type ServerTestReport = {
  jobId: string;
  /** 설비 이름. 서버가 모르면 null */
  deviceName: string | null;
  passed: boolean;
  checkedAt: string;
  /** 근거 주소. 없으면 null — 화면은 작업 진행 화면으로 안내한다 */
  evidenceUrl: string | null;
};
export type ServerTestSummary = {
  /** false면 숫자 대신 "측정 전" */
  measured: boolean;
  jobsTested: number;
  passed: number;
  failed: number;
  reports: ServerTestReport[];
};
export type RegressionRun = {
  id: string;
  startedAt: string;
  finishedAt: string | null;
  /** 계약 D2는 통과율만 준다(total · passed 없음) */
  total: number | null;
  passed: number | null;
  failed: number;
  passRate: number | null;
};
export type Regression = { runs: RegressionRun[]; evalScoresAvailable: boolean };
