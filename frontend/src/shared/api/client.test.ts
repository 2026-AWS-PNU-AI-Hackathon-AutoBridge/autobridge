import { http, HttpResponse } from 'msw';
import { server } from '@tests/msw/server';
import { describe, it, expect, vi } from 'vitest';
import { ApiError, client, readCsrf, request, retryQuery, writeHeaders } from './client';
import { describeApiError } from './errors';

const problem = {
  type: 'about:blank',
  title: '입력값을 확인해 주세요.',
  status: 400,
  detail: 'unit is required',
  instance: '/v1/chat',
  code: 'VALIDATION_FAILED',
  requestId: 'req_1',
};
const problemJson = (status: number, body = problem, headers: Record<string, string> = {}) =>
  HttpResponse.json(
    { ...body, status },
    { status, headers: { 'Content-Type': 'application/problem+json', ...headers } },
  );
const chat = (key: string) =>
  request(
    (signal) =>
      client.POST('/v1/chat', {
        params: { header: writeHeaders(key) },
        body: { prompt: 'test', jobId: null, deviceId: null, screen: 'bms' },
        signal,
      }),
    { idempotent: true },
  );
const me = () => request((signal) => client.GET('/v1/me', { signal }));

describe('API 호출 결과 처리', () => {
  it('RFC 9457 오류는 서버 문장을 그대로 쓰고 요청 ID를 남긴다', async () => {
    server.use(http.get('http://localhost/api/v1/me', () => problemJson(400)));
    const error = await me().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION_FAILED',
      requestId: 'req_1',
      message: '입력값을 확인해 주세요.',
    });
  });

  it('problem+json이 아닌 실패는 상태별 사용자 문장으로 바꾼다', async () => {
    server.use(
      http.get('http://localhost/api/v1/me', () => new HttpResponse('<html>', { status: 404 })),
    );
    await expect(me()).rejects.toMatchObject({ status: 404, message: '대상을 찾을 수 없습니다.' });
    server.use(
      http.get('http://localhost/api/v1/me', () => new HttpResponse('<html>', { status: 502 })),
    );
    await expect(me()).rejects.toMatchObject({ message: expect.stringMatching(/서버 오류/) });
  });

  it('네트워크가 끊기면 영어 예외 대신 한국어 문장의 ApiError를 던진다', async () => {
    server.use(http.get('http://localhost/api/v1/me', () => HttpResponse.error()));
    const error = await me().catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'network', status: 0 });
    expect(describeApiError(error)).toMatch(/서버에 연결하지 못했습니다/);
  });

  it('성공 상태인데 JSON이 아니면 형식 오류로 본다', async () => {
    server.use(
      http.get(
        'http://localhost/api/v1/me',
        () =>
          new HttpResponse('<!doctype html>', {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
      ),
    );
    await expect(me()).rejects.toMatchObject({ kind: 'format' });
  });

  it('호출한 쪽이 취소하면 AbortError를 그대로 던진다', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      request((signal) => client.GET('/v1/me', { signal }), { signal: controller.signal }),
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('401이면 로그인 화면으로 보내는 신호를 낸다', async () => {
    const listener = vi.fn();
    window.addEventListener('autobridge:unauthorized', listener);
    server.use(http.get('http://localhost/api/v1/me', () => problemJson(401)));
    await expect(me()).rejects.toBeInstanceOf(ApiError);
    expect(listener).toHaveBeenCalledOnce();
    window.removeEventListener('autobridge:unauthorized', listener);
  });

  it('조회는 일시 오류만 다시 시도한다', () => {
    expect(retryQuery(0, new ApiError({ kind: 'http', status: 400 }))).toBe(false);
    expect(retryQuery(0, new ApiError({ kind: 'http', status: 404 }))).toBe(false);
    expect(retryQuery(1, new ApiError({ kind: 'http', status: 503 }))).toBe(true);
    expect(retryQuery(0, new ApiError({ kind: 'network' }))).toBe(true);
    expect(retryQuery(2, new ApiError({ kind: 'network' }))).toBe(false);
  });

  it('XSRF 토큰은 그 쿠키에서만 읽는다', () => {
    expect(readCsrf('other=1; XSRF-TOKEN=abc%201')).toBe('abc%201');
    expect(readCsrf('other=1')).toBeUndefined();
  });
});

it('쓰기 재시도는 같은 멱등 키 · 요청 ID 형식 · 풀어 쓴 CSRF 토큰을 보낸다', async () => {
  document.cookie = 'XSRF-TOKEN=token%20value';
  const keys: string[] = [];
  const headers: string[] = [];
  server.use(
    http.post('http://localhost/api/v1/chat', ({ request }) => {
      keys.push(request.headers.get('Idempotency-Key')!);
      headers.push(request.headers.get('X-XSRF-TOKEN')!);
      expect(request.headers.get('X-Request-Id')).toMatch(/^[\da-f-]{36}$/);
      return keys.length === 1
        ? problemJson(429, { ...problem, code: 'RATE_LIMITED' }, { 'Retry-After': '0' })
        : HttpResponse.json({ jobId: 'job_test', status: 'queued' });
    }),
  );
  expect(await chat('one-action')).toEqual({ jobId: 'job_test', status: 'queued' });
  expect(keys).toEqual(['one-action', 'one-action']);
  expect(headers).toEqual(['token value', 'token value']);
});

it('긴 Retry-After나 다른 4xx는 다시 보내지 않는다', async () => {
  let calls = 0;
  server.use(
    http.post('http://localhost/api/v1/chat', () => {
      calls++;
      return problemJson(429, problem, { 'Retry-After': '11' });
    }),
  );
  await expect(chat('once')).rejects.toBeInstanceOf(ApiError);
  expect(calls).toBe(1);
});
