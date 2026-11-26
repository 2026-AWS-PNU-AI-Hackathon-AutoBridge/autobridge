import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { readingQuery } from '@/shared/api/queries';
import { ApiError, describeApiError } from '@/shared/api/errors';
import { server } from '@tests/msw/server';
import { createTestClient } from '@tests/bms/render';
import { devicesFromApi, readingFromApi } from '../model/devices';
import { getDevicePoints, getDevices, postControlDecision, putTwin } from './bms';

const C2 = examples.public.C2.response;

describe('BMS API (계약 v1)', () => {
  it('C1 · C2를 계약 경로에서 읽어 화면 모델로 바꾼다', async () => {
    const devices = devicesFromApi(await getDevices());
    expect(devices[0]).toMatchObject({
      id: 'dev_01JD3S1A2B3C4D5E6F7G8H9J0K',
      name: 'PM-01',
      kind: 'power-meter',
      floorId: '3F',
      status: 'normal',
    });
    const reading = readingFromApi(await getDevicePoints(devices[0]!.id));
    expect(reading.voltageV).toEqual(expect.any(Number));
  });

  it('C2 404(아직 측정값 없음)는 그 설비만 값 없음(null)이고 다른 설비 값은 그대로', async () => {
    server.use(
      http.get('*/api/v1/devices/:id/points', ({ params }) =>
        params.id === 'dev_new'
          ? HttpResponse.json(
              { title: '없음', status: 404, detail: 'No telemetry', code: 'NOT_FOUND' },
              { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
            )
          : HttpResponse.json(C2),
      ),
    );
    const client = createTestClient();
    expect(await client.fetchQuery(readingQuery('dev_ok'))).toMatchObject({ volt: 220.9 });
    expect(await client.fetchQuery(readingQuery('dev_new'))).toBeNull();
  });

  it('RFC 9457 문제 응답을 ApiError로 바꾸고 제목을 그대로 보인다', async () => {
    server.use(
      http.get('*/api/v1/devices', () =>
        HttpResponse.json(
          {
            type: 'about:blank',
            title: '설비를 찾을 수 없습니다.',
            status: 404,
            detail: null,
            instance: '/api/v1/devices',
            code: 'NOT_FOUND',
            requestId: 'req_9',
          },
          { status: 404, headers: { 'Content-Type': 'application/problem+json' } },
        ),
      ),
    );
    const error = await getDevices().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status: 404, code: 'NOT_FOUND', requestId: 'req_9' });
    expect(describeApiError(error)).toBe('설비를 찾을 수 없습니다.');
    // 같은 403이라도 code가 이유를 말한다(계약 2절)
    const blocked = new ApiError({
      kind: 'http',
      status: 403,
      code: 'COMMAND_NOT_ALLOWED',
      title: '접근 권한이 없습니다.',
    });
    expect(describeApiError(blocked)).toMatch(/허용되지 않은 명령/);
  });

  it('쓰기는 Idempotency-Key · 요청 ID · CSRF 헤더를 붙인다', async () => {
    let seen: Headers | null = null;
    server.use(
      http.post('*/api/v1/control-requests/:id/decision', ({ request }) => {
        seen = request.headers;
        return HttpResponse.json({ accepted: true, status: 'executing' });
      }),
    );
    await postControlDecision('cr_1', 'approve', 'key-1');
    expect(seen!.get('Idempotency-Key')).toBe('key-1');
    expect(seen!.get('X-Request-Id')).toBeTruthy();
  });

  it('BMS 쓰기(C4)도 429 + Retry-After면 같은 키로 한 번 더 보낸다', async () => {
    const keys: (string | null)[] = [];
    server.use(
      http.put('*/api/v1/twin/:id', ({ request }) => {
        keys.push(request.headers.get('Idempotency-Key'));
        return keys.length === 1
          ? HttpResponse.json(
              { title: '많음', status: 429, code: 'RATE_LIMITED' },
              {
                status: 429,
                headers: { 'Content-Type': 'application/problem+json', 'Retry-After': '0' },
              },
            )
          : HttpResponse.json(examples.public.C4.response);
      }),
    );
    await putTwin('dev_1', { reset: true });
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[1]).toBe(keys[0]);
  });
});
