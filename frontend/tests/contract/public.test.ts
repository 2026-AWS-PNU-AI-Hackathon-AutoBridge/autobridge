import { beforeAll, afterAll, beforeEach, describe, it, expect } from 'vitest';
import Ajv from 'ajv/dist/2020';
import addFormats from 'ajv-formats';
import contract from '@contracts/openapi.public.json';
import examples from '@contracts/examples.json';
import { server } from '@tests/msw/server';
import { resetMock, makePoints, operations, sample, problem } from '@tests/msw/handlers';
const ajv = new Ajv({ strict: false, allErrors: true });
addFormats(ajv);
ajv.addSchema({ ...contract, $id: 'contract' });
const checked = new Set<string>();
const example = (id: string, kind: 'request' | 'response') =>
  (examples.public as Record<string, { request?: unknown; response?: unknown }>)[id]?.[kind];
function validateSchema(value: unknown, ref: string) {
  const validate = ajv.compile({ $ref: 'contract' + ref });
  expect(validate(value), JSON.stringify(validate.errors)).toBe(true);
}
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
beforeEach(() => resetMock());
afterAll(() => server.close());
describe('all public operations', () => {
  for (const { operation } of operations) {
    const key = operation.operationId.split('_')[0];
    it(key + ' sample matches response schema', () => {
      const data = example(key, 'response');
      const op = Object.values(contract.paths)
        .flatMap((x) => Object.values(x))
        .find((x) => x.operationId === operation.operationId)!;
      const responses = op.responses as Record<
        string,
        { content?: Record<string, { schema: { $ref: string } }> }
      >;
      const success = Object.entries(responses).find(([code]) => code.startsWith('2'))!;
      const ref = success[1].content?.['application/json']?.schema.$ref;
      if (ref) validateSchema(data, ref);
      else expect(success[0]).toBe('204');
      checked.add(key);
    });
  }
  it('no pending operations', () => {
    expect(operations).toHaveLength(33);
    expect(checked.size).toBe(33);
    expect(
      makePoints().every((p) => {
        validateSchema(p, '#/components/schemas/Job/properties/points/items');
        return true;
      }),
    ).toBe(true);
    validateSchema(problem(503, 'INTERNAL', '목 오류'), '#/components/schemas/Problem');
  });
});
it('HTTP handlers: idempotency + review guards + edits + B3 approval + artifacts', async () => {
  const origin = 'http://localhost';
  const request = async (method: string, path: string, body?: unknown, key?: string) =>
    fetch(origin + '/api/v1' + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const seed = sample<{ jobId: string }>('A5.res');
  let response = await request('POST', `/jobs/${seed.jobId}/approve`, {}, 'approval');
  expect(response.status).toBe(409);
  const upload = await request('POST', '/uploads', sample('A1.req'));
  const ticket = await upload.json();
  await fetch(ticket.uploadUrl, { method: 'PUT', body: 'mock PDF' });
  const input = { ...sample<Record<string, unknown>>('A4.req'), docKey: ticket.docKey };
  const [a, b] = await Promise.all([
    request('POST', '/jobs', input, 'same-action'),
    request('POST', '/jobs', input, 'same-action'),
  ]);
  expect((await a.json()).jobId).toBe((await b.json()).jobId);
  expect(
    (await request('POST', '/jobs', { ...input, request: 'different' }, 'same-action')).status,
  ).toBe(409);
  for (const id of ['power_active_total', 'energy_active_import']) {
    response = await request('POST', `/jobs/${seed.jobId}/review`, {
      pointId: id,
      decision: 'ok',
      changes: null,
      note: null,
    });
    expect(response.status).toBe(200);
    validateSchema(await response.json(), '#/components/schemas/ReviewResult');
  }
  response = await request('POST', `/jobs/${seed.jobId}/approve`, {}, 'approval-2');
  expect(response.status).toBe(200);
  validateSchema(await response.json(), '#/components/schemas/ApproveResult');
  response = await request('GET', `/jobs/${seed.jobId}/artifacts`);
  validateSchema(await response.json(), '#/components/schemas/ArtifactList');
});
// Exercise real HTTP handlers, not only the source examples.
for (const { path, method, operation } of operations) {
  const code = operation.operationId.split('_')[0];
  it(code + ' live mock response matches contract', async () => {
    const job = examples.public.A5.response.jobId;
    const device = examples.public.C1.response.items[0].deviceId;
    const call = (verb: string, p: string, body?: unknown) =>
      fetch('http://localhost/api/v1' + p, {
        method: verb.toUpperCase(),
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    let payload = example(code, 'request');
    if (['A2', 'A4'].includes(code)) {
      const r = await call('post', '/uploads', examples.public.A1.request);
      const ticket = await r.json();
      await fetch(ticket.uploadUrl, { method: 'PUT', body: 'mock' });
      payload = { ...(payload as object), docKey: ticket.docKey };
    }
    if (['B3', 'B4'].includes(code)) {
      for (const pointId of ['power_active_total', 'energy_active_import'])
        await call('post', `/jobs/${job}/review`, {
          pointId,
          decision: 'ok',
          changes: null,
          note: null,
        });
      if (code === 'B4') await call('post', `/jobs/${job}/approve`, {});
    }
    const actual = path
      .replace(/^\/v1/, '')
      .replace('{jobId}', job)
      .replace('{deviceId}', device)
      .replace('{pointId}', 'energy_active_import')
      .replace('{requestId}', examples.public.E3.response.items[0].requestId)
      .replace('{profileId}', examples.public.F1.response.items[0].profileId);
    const response = await call(method, actual, method === 'get' ? undefined : (payload ?? {}));
    expect(response.ok, code + ' ' + (await response.clone().text())).toBe(true);
    const op = Object.values(contract.paths)
      .flatMap((x) => Object.values(x))
      .find((x) => x.operationId === operation.operationId)!;
    const def = (
      op.responses as Record<string, { content?: Record<string, { schema: { $ref: string } }> }>
    )[String(response.status)];
    const ref = def.content?.['application/json']?.schema.$ref;
    if (ref) validateSchema(await response.json(), ref);
    else expect(response.status).toBe(204);
  });
}
it('empty and error scenario HTTP payloads are valid, unsafe execute is blocked', async () => {
  for (const path of ['/jobs', '/devices', '/control-requests', '/notifications', '/registry']) {
    const empty = await fetch('http://localhost/api/v1' + path, {
      headers: { 'X-Mock-Scenario': 'empty' },
    });
    expect(empty.status).toBe(200);
    const error = await fetch('http://localhost/api/v1' + path, {
      headers: { 'X-Mock-Scenario': 'error' },
    });
    expect(error.status).toBe(503);
    validateSchema(await error.json(), '#/components/schemas/Problem');
  }
  const result = await fetch(
    'http://localhost/api/v1/control-requests/' +
      examples.public.E3.response.items[0].requestId +
      '/decision',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ decision: 'execute' }),
    },
  );
  expect(result.status).toBe(403);
});
it('A5 always sends points: empty without include=points, filled with it', async () => {
  const job = examples.public.A5.response.jobId;
  for (const [query, filled] of [
    ['', false],
    ['?include=points', true],
  ] as const) {
    const response = await fetch(`http://localhost/api/v1/jobs/${job}${query}`);
    const body = await response.json();
    validateSchema(body, '#/components/schemas/Job');
    expect(body.points.length > 0, query).toBe(filled);
  }
});
