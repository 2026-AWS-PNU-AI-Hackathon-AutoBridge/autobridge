import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { ApiError } from '@/shared/api/errors';
import type { Schema } from '@/types/api';
import { server } from '@tests/msw/server';
import { commandLabel } from '../control/control-format';
import { ackAlarm } from '../data/alarm-ack';
import { finishDiagnosis, requestDiagnosis, startDiagnosis } from '../diagnosis/diagnosis-service';
import { controlRequestsFromApi } from './control';
import { diagnosisFromApi } from './diagnosis';

const ex = examples.public;
const E2 = ex.E2.response as Schema<'Diagnosis'>;
const E3 = ex.E3.response as Schema<'ControlList'>;
const item = E3.items[0]!;

describe('계약 응답 → BMS 화면 모델 (E2 · E3)', () => {
  it('E2 리포트는 근거가 붙은 끝난 진단이 된다', () => {
    const job = diagnosisFromApi(E2, 'PM-01');
    expect(job).toMatchObject({
      jobId: 'dev_01JD3S1A2B3C4D5E6F7G8H9J0K@2026-11-21T05:20:00Z',
      deviceId: 'dev_01JD3S1A2B3C4D5E6F7G8H9J0K',
      deviceName: 'PM-01',
      status: 'DONE',
      completedAt: Date.parse('2026-11-21T05:20:00Z'),
      error: null,
      reportOnly: true,
    });
    expect(job.finding).toMatchObject({
      title: E2.finding,
      evidence: [E2.finding, '역률 경보 켜짐', 'p.13 · Status Flag bit3 역률'],
      causes: E2.causes,
    });
    // 권고: controlRequestId가 있으면 제어 제안(E3)으로 잇고, 없으면 점검 권고
    expect(job.finding?.recommendations).toEqual([
      {
        id: 'rec-1',
        type: 'inspection',
        text: '역률 보상 콘덴서 뱅크 동작 확인',
        reason: '역률 경보(30527번 3번 비트)가 켜짐',
      },
      {
        id: 'rec-2',
        type: 'control',
        text: '월 점검 뒤 최대 수요전력 기록 초기화',
        reason: '기록 초기화는 누적 전력량에 영향 없음',
        targetDeviceId: 'dev_01JD3S1A2B3C4D5E6F7G8H9J0K',
        targetDeviceName: 'PM-01',
        command: null,
      },
    ]);
    expect(job.proposals).toEqual({ 'rec-2': { requestId: 'cr_01JD3V0A2B3C4D5E6F7G8H9J0K' } });
    // causes · recommendations가 없는 리포트도 읽는다
    const { causes: _c, recommendations: _r, ...old } = E2;
    expect(diagnosisFromApi(old, 'PM-01').finding).toMatchObject({
      causes: [],
      recommendations: [],
    });
    const calm = {
      ...E2,
      finding: '',
      alarms: { pf: false, freq: false, thd: false },
      causes: [],
      recommendations: [],
    };
    expect(diagnosisFromApi(calm, 'x').finding).toBeNull();
    // 권고에 없는 suggestedRequestId는 "운영 Agent 제어 제안" 권고로 보인다
    expect(diagnosisFromApi({ ...calm, suggestedRequestId: 'cr_1' }, 'x')).toMatchObject({
      finding: { recommendations: [{ id: 'suggested', type: 'control' }] },
      proposals: { suggested: { requestId: 'cr_1' } },
    });
    expect(() => diagnosisFromApi({ ...E2, createdAt: 'later' }, 'x')).toThrow(ApiError);
  });

  it('E3 제안은 Modbus 명령 · 근거 · 영향 · 상태를 그대로 담는다', () => {
    const [req] = controlRequestsFromApi(E3);
    expect(req).toEqual({
      id: 'cr_01JD3V0A2B3C4D5E6F7G8H9J0K',
      origin: 'diagnosis',
      diagnosisRef: null,
      version: 1,
      deviceId: item.deviceId,
      deviceName: 'PM-01',
      floorId: '3F',
      command: {
        type: 'modbus.write',
        name: 'MAX DEMAND W RESET',
        register: 1101,
        address: 1100,
        fc: 5,
        value: 65280,
      },
      reason: item.reason,
      impact: '최대 수요전력 기록만 0. 누적 전력량은 그대로',
      evidence: [{ text: '16행 · 1101 1100 2 MAX DEMAND W RESET - - F001 W -', page: 1 }],
      audit: [{ ts: '2026-11-21T05:30:00Z', actor: 'ops-agent', action: 'proposed', detail: null }],
      requestedAt: '2026-11-21T05:30:00Z',
      expiresAt: '2026-11-21T06:00:00Z',
      status: 'pending',
      decidedAt: null,
      execution: 'not-connected',
      risk: 'low',
    });
    expect(commandLabel(req!.command)).toBe('MAX DEMAND W RESET');
    const one = (patch: Partial<typeof item>) =>
      controlRequestsFromApi({ ...E3, items: [{ ...item, ...patch }] })[0];
    expect(one({ status: 'done' })).toMatchObject({
      status: 'approved',
      execution: 'done',
      decidedAt: item.updatedAt,
    });
    expect(one({ status: 'executing' })).toMatchObject({ status: 'approved', execution: 'queued' });
    expect(one({ status: 'rejected' })).toMatchObject({ status: 'rejected' });
    // 서버가 주지 않은 칸은 설비 ID · 빈 값 · null, 모르는 위험도는 "미정"
    expect(
      one({
        deviceName: null,
        floor: null,
        expiresAt: undefined,
        version: null,
        risk: 'odd' as never,
      }),
    ).toMatchObject({
      deviceName: item.deviceId,
      floorId: '',
      expiresAt: null,
      version: null,
      risk: null,
    });
    expect(one({ proposedBy: 'usr_1' })?.origin).toBe('manual');
    expect(() => one({ status: 'x' as never })).toThrow(ApiError);
  });
});

describe('진단 요청 (E2 · E6 · A5)', () => {
  it('E2는 최근 리포트(200)를 돌려준다', async () => {
    server.use(http.get('*/api/v1/devices/:id/diagnosis', () => HttpResponse.json(E2)));
    const res = await requestDiagnosis(item.deviceId, 'PM-01', undefined);
    expect(res.httpStatus).toBe(200);
    expect(res.job?.status).toBe('DONE');
  });

  it('E6 새 진단 → A5가 끝나면 E2를 다시 읽어 결과로 바꾼다', async () => {
    let body: unknown = null;
    server.use(
      http.post('*/api/v1/devices/:id/diagnosis', async ({ request }) => {
        body = await request.json();
        return HttpResponse.json(ex.E6.response, { status: 202 });
      }),
      http.get('*/api/v1/devices/:id/diagnosis', () => HttpResponse.json(E2)),
    );
    const started = await startDiagnosis(item.deviceId, 'PM-01');
    expect(body).toEqual({ prompt: null });
    expect(started).toMatchObject({
      httpStatus: 202,
      job: { jobId: ex.E6.response.jobId, status: 'RUNNING' },
    });
    const job = started.job!;
    const at = '2026-11-21T05:40:00Z';
    expect(
      await finishDiagnosis(job, { status: 'done', updatedAt: at, error: null }),
    ).toMatchObject({
      jobId: ex.E6.response.jobId,
      status: 'DONE',
      reportOnly: false,
      completedAt: Date.parse(at),
      finding: { causes: E2.causes },
    });
    expect(
      await finishDiagnosis(job, { status: 'failed', updatedAt: at, error: 'Bedrock 응답 없음' }),
    ).toMatchObject({ status: 'FAILED', error: 'Bedrock 응답 없음' });
    expect(
      await finishDiagnosis(job, { status: 'needs_human', updatedAt: at, error: null }),
    ).toMatchObject({ status: 'FAILED', error: expect.stringContaining('needs_human') });
  });

  it('E7 경보 확인은 메모와 함께 보내고 서버 기록을 돌려준다', async () => {
    let body: unknown = null;
    let key: string | null = null;
    server.use(
      http.post('*/api/v1/devices/:id/alarm-ack', async ({ request }) => {
        body = await request.json();
        key = request.headers.get('Idempotency-Key');
        return HttpResponse.json(ex.E7.response);
      }),
    );
    expect(await ackAlarm(item.deviceId, ' 현장 확인 중 ')).toEqual(ex.E7.response.alarmAck);
    expect(body).toEqual({ note: '현장 확인 중' });
    expect(key).toBeTruthy();
  });

  it('E2 204(아직 리포트 없음)는 "진단 없음"이지 형식 오류가 아니다', async () => {
    server.use(
      http.get('*/api/v1/devices/:id/diagnosis', () => new HttpResponse(null, { status: 204 })),
    );
    expect(await requestDiagnosis('dev_1', 'PM-01', undefined)).toEqual({
      httpStatus: 204,
      job: null,
    });
  });

  const problem = (status: number, detail: string, body = true) =>
    http.get('*/api/v1/devices/:id/diagnosis', () =>
      body
        ? HttpResponse.json(
            { title: 'Not found', status, detail, code: 'NOT_FOUND', requestId: 'r' },
            { status, headers: { 'Content-Type': 'application/problem+json' } },
          )
        : new HttpResponse('', { status: 200 }),
    );

  it('E2 404 "Diagnosis not found"는 리포트 없음, 설비 404와 빈 200은 오류로 남는다', async () => {
    server.use(problem(404, 'Diagnosis not found'));
    expect(await requestDiagnosis('dev_1', 'PM-01', undefined)).toEqual({
      httpStatus: 204,
      job: null,
    });
    server.use(problem(404, 'Device not found'));
    await expect(requestDiagnosis('dev_x', 'x', undefined)).rejects.toMatchObject({
      kind: 'http',
      status: 404,
    });
    server.use(problem(200, '', false));
    await expect(requestDiagnosis('dev_1', 'x', undefined)).rejects.toMatchObject({
      kind: 'format',
    });
  });
});
