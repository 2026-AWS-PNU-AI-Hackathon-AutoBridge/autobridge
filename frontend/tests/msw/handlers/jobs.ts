// 업로드 · 요청 해석 · 연동 작업(A1~A7)과 작업을 만드는 다른 연산(C5 고장 시험 · E1 대화 · E6 진단).
import { interpretMockRequest } from '../interpretation';
import type { Job, JobCreate, Schema } from '@/types/api';
import type { OpHandler } from './context';
import { clock, copy } from './examples';
import { makePoints } from './points';
import { fail, param, persist, store } from './store';

const JOB_STATUSES = [
  'queued',
  'running',
  'repairing',
  'review',
  'approved',
  'done',
  'failed',
  'needs_human',
];
const STEPS = ['inspect', 'parse', 'standardize', 'validate', 'generate', 'twin_test'];

/** A1 업로드 티켓: 시험 더블의 업로드 주소(/__mock/upload/:docKey)를 준다 */
const uploadTicket: OpHandler = ({ body, request, send }) => {
  const ticket = copy<Schema<'UploadTicket'>>('A1.res');
  const id = 'doc_mock_' + crypto.randomUUID();
  store.uploads[id] = { name: String(body.fileName), uploaded: false };
  return send({
    ...ticket,
    docKey: id,
    uploadUrl: new URL('/__mock/upload/' + id, request.url).href,
    headers: { 'Content-Type': String(body.contentType) },
    expiresAt: new Date(Date.now() + 600000).toISOString(),
  });
};

/** A2 요청 해석: 낱말로 정해진 답(AI 없음). 업로드가 끝난 문서만 받는다 */
const interpret: OpHandler = ({ body, url, send }) => {
  const result = interpretMockRequest(String(body.request ?? ''));
  if (!store.uploads[String(body.docKey)]?.uploaded)
    return fail(400, 'VALIDATION_FAILED', '파일 업로드를 먼저 완료해 주세요.', url.pathname);
  return send(result);
};

/** A4 연동 작업 만들기 → queued. 진행은 A5가 시각에 따라 지어낸다 */
const createJob: OpHandler = ({ body, url, send }) => {
  const input = body as unknown as JobCreate;
  if (
    !input.device?.name.trim() ||
    !input.request?.trim() ||
    !store.uploads[input.docKey]?.uploaded
  )
    return fail(400, 'VALIDATION_FAILED', '설비 이름·요청·업로드를 확인해 주세요.', url.pathname);
  const job = copy<Job>('A5.res');
  const id = 'job_mock_' + crypto.randomUUID();
  Object.assign(job, {
    jobId: id,
    status: 'queued',
    step: 'inspect',
    progress: { done: 0, total: 6 },
    device: input.device,
    doc: { docKey: input.docKey, fileName: store.uploads[input.docKey].name, docType: 'text_pdf' },
    mode: input.mode,
    fromCache: false,
    source: input.source,
    createdAt: clock(),
    updatedAt: clock(),
    elapsedS: 0,
    points: makePoints(),
    reviewLeft: 2,
    error: null,
    executionId: null,
  });
  job.points?.forEach(
    (p) => (p.kind = input.wanted.includes(p.pointId) ? 'requested' : 'recommended'),
  );
  store.jobs[id] = { job, input, version: 1, created: Date.now() };
  return send({ jobId: id, status: 'queued' }, 202);
};

/** A7 작업 목록 */
const listJobs: OpHandler = ({ scenario, send }) =>
  send({
    items:
      scenario === 'empty'
        ? []
        : Object.values(store.jobs).map(({ job }) => ({
            jobId: job.jobId,
            type: job.type,
            status: job.status,
            deviceName: job.device?.name ?? null,
            progress: job.progress,
            source: job.source,
            updatedAt: job.updatedAt,
            createdAt: job.createdAt,
            stage: job.step,
            tokens: job.tokens,
            costUsd: job.costUsd,
          })),
    nextCursor: null,
  });

/** 진행 중인 작업을 만든 뒤 지난 시간으로 단계를 정한다: 1초 queued, 6초 running, 8초 repairing, 뒤에 review · done */
function advance(rec: { job: Job; created: number }) {
  const job = rec.job;
  const elapsed = Math.max(0, (Date.now() - rec.created) / 1000);
  job.elapsedS = elapsed;
  job.status =
    elapsed < 1
      ? 'queued'
      : elapsed < 6
        ? 'running'
        : elapsed < 8
          ? 'repairing'
          : job.type === 'chat'
            ? 'done'
            : 'review';
  job.progress = { done: Math.min(6, Math.floor(elapsed)), total: 6 };
  job.step =
    job.status === 'review'
      ? 'finish'
      : job.status === 'repairing'
        ? 'repair'
        : (STEPS[Math.min(job.progress.done, 5)] as Job['step']);
  job.repair = {
    attempt: elapsed >= 6 ? 1 : 0,
    max: 3,
    state: elapsed >= 8 ? 'passed' : elapsed >= 6 ? 'repairing' : 'idle',
  };
  job.logs = [
    {
      ts: clock(),
      step: job.step ?? 'finish',
      level: 'info',
      message: '처리 단계를 갱신했습니다.',
    },
  ];
  if (job.type === 'chat' && job.status === 'done')
    job.result = {
      answer: '예시 답변: 누적 전력량에는 Giga 합산과 현장 설정 확인이 필요합니다.',
      evidence: [makePoints()[3].evidence],
      agent: 'repair',
      createdRequestId: null,
    } satisfies Schema<'ChatResult'> as unknown as Job['result'];
}

/** A5 작업 진행. ?jobStatus=로 상태를 고정할 수 있다 */
const getJob: OpHandler = ({ rec, url, send }) => {
  const job = rec.job;
  const forced = param('jobStatus');
  if (forced && JOB_STATUSES.includes(forced)) job.status = forced as Job['status'];
  else if (['queued', 'running', 'repairing'].includes(job.status)) advance(rec);
  job.updatedAt = clock();
  persist();
  const response = structuredClone(job);
  // 계약은 points를 필수로 둔다. include=points가 없으면 빈 배열(실제 서버는 칸을 뺀다)
  if (url.searchParams.get('include') !== 'points') response.points = [];
  return send(response);
};

/** C5 고장 시험 · E1 대화 · E6 진단: 작업을 만들고 202 */
const createSideJob: OpHandler = ({ op, send }) => {
  const job = copy<Job>('A5.res');
  job.jobId = 'job_mock_' + crypto.randomUUID();
  job.type = op === 'E1' ? 'chat' : op === 'E6' ? 'diagnosis' : 'fault_test';
  job.status = 'queued';
  job.device = null;
  job.doc = null;
  job.createdAt = clock();
  job.result = null;
  job.executionId = null;
  job.points = [];
  store.jobs[job.jobId] = {
    job,
    input: copy<JobCreate>('A4.req'),
    version: 1,
    created: Date.now(),
  };
  return send({ jobId: job.jobId, status: 'queued' }, 202);
};

export const jobHandlers: Record<string, OpHandler> = {
  A1: uploadTicket,
  A2: interpret,
  A3: ({ send }) => send(copy('A3.res')),
  A4: createJob,
  A5: getJob,
  A6: ({ rec, send }) => send({ ...copy<Schema<'Trace'>>('A6.res'), jobId: rec.job.jobId }),
  A7: listJobs,
  C5: createSideJob,
  E1: createSideJob,
  E6: createSideJob,
};
