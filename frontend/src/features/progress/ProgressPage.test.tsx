import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { server } from '@tests/msw/server';
import { mockStore, problem, resetMock, sample } from '@tests/msw/handlers';
import { renderRoutes } from '@tests/render';
import { queryKeys } from '@/shared/api/client';
import type { Job, JobCreate } from '@/types/api';
import ProgressPage from './ProgressPage';

const seeded = sample<Job>('A5.res').jobId;

// 시험마다 검토 대기 작업 하나가 있는 처음 상태에서 시작한다
beforeEach(() => resetMock());

function renderAt(path: string) {
  const user = userEvent.setup();
  const view = renderRoutes(path, [
    { path: '/jobs', element: <ProgressPage /> },
    { path: '/jobs/:jobId', element: <ProgressPage /> },
    { path: '/jobs/:jobId/review', element: <p>검토 화면</p> },
    { path: '/request', element: <p>요청 화면</p> },
  ]);
  return { user, ...view };
}

/** 시험 더블의 작업 하나를 원하는 상태로 바꾼다 */
function setJob(patch: Partial<Job>) {
  Object.assign(mockStore.jobs[seeded]!.job, patch);
}

const unavailable = () =>
  HttpResponse.json(problem(503, 'UPSTREAM_AI_FAILED', '잠시 뒤 다시 시도해 주세요.'), {
    status: 503,
    headers: { 'Content-Type': 'application/problem+json' },
  });

describe('처리 진행 목록(/jobs)', () => {
  it('상태 묶음과 검색으로 거르고, 검토 대기 작업은 검토 화면으로 잇는다', async () => {
    const { user, query } = renderAt('/jobs');
    const link = await screen.findByRole('link', { name: /GIMAC|연동 설비|PM/ });
    expect(link).toHaveAttribute('href', `/jobs/${seeded}/review`);
    await user.click(screen.getByRole('button', { name: /^검토 대기 1/ }));
    expect(screen.getAllByRole('link')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: /^처리 중 0/ }));
    expect(screen.getByText(/조건에 맞는 작업이 없습니다/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: /^전체/ }));
    await user.type(screen.getByLabelText('작업 검색'), '없는작업');
    expect(screen.queryAllByRole('link')).toHaveLength(0);
    query.clear();
  });

  it('작업이 없으면 다음 할 일(연동 요청)을 안내한다', async () => {
    mockStore.jobs = {};
    const { query } = renderAt('/jobs');
    expect(await screen.findByText('진행 중인 연동 요청이 없어요')).toBeVisible();
    query.clear();
  });

  it('목록을 못 받으면 다시 묻는 동안에도 같은 오류 경고 하나를 그대로 둔다', async () => {
    let calls = 0;
    server.use(
      http.get('http://localhost/api/v1/jobs', () => {
        calls += 1;
        return unavailable();
      }),
    );
    const { user, query } = renderAt('/jobs');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('잠시 뒤 다시 시도해 주세요.');
    const requestId = alert.textContent;
    await user.click(within(alert).getByRole('button', { name: '다시 시도' }));
    // 다시 묻는 중에도 로딩으로 바뀌지 않는다(경고를 새로 읽지 않음)
    expect(screen.queryByRole('status', { name: '불러오는 중' })).toBeNull();
    await waitFor(() => expect(calls).toBe(2));
    expect(screen.getByRole('alert')).toBe(alert);
    // 같은 글(요청 ID 포함) 그대로
    expect(alert.textContent).toBe(requestId);
    query.clear();
  });
});

describe('작업 하나의 진행(/jobs/:id)', () => {
  it('검토 대기가 되면 모든 단계를 마친 것으로 보이고, 자동 이동을 멈출 수 있다', async () => {
    const { user, query } = renderAt(`/jobs/${seeded}`);
    expect(await screen.findByText('검토할 준비가 됐어요')).toBeVisible();
    expect(screen.getAllByText('완료').length).toBeGreaterThanOrEqual(6);
    expect(screen.getByText(/초 후 검토 화면으로 이동합니다/)).toBeVisible();
    await user.click(screen.getByRole('button', { name: '자동 이동 중지' }));
    expect(screen.getByText('작업 주소를 다시 열어도 이어서 확인합니다.')).toBeVisible();
    // 단계를 누르면 그 단계의 기록만 보인다
    await user.click(screen.getByRole('button', { name: /표 읽기/ }));
    expect(screen.getByRole('button', { name: /표 읽기/ })).toHaveAttribute('aria-pressed', 'true');
    await user.click(screen.getByRole('button', { name: '전체 보기' }));
    expect(screen.getByRole('link', { name: '자세히 →' })).toHaveAttribute(
      'href',
      `/agent/${seeded}`,
    );
    query.clear();
  });

  it('검토 대기가 되면 3초 뒤 검토 화면으로 간다', async () => {
    const { query } = renderAt(`/jobs/${seeded}`);
    await waitFor(
      () => expect(screen.getByTestId('location')).toHaveTextContent(`/jobs/${seeded}/review`),
      { timeout: 4500 },
    );
    query.clear();
  });

  it('실패한 작업은 원인과 다음 조치를 보이고, 같은 입력으로 다시 실행한다', async () => {
    setJob({
      status: 'failed',
      step: 'parse',
      error: { code: 'UNREADABLE', title: '문서를 읽지 못했습니다' },
    });
    const { user, query } = renderAt(`/jobs/${seeded}`);
    expect(await screen.findByText('작업에 실패했습니다')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('문서를 읽지 못했습니다');
    // 이 브라우저에서 요청한 입력이 없으면 요청 화면으로 안내한다
    expect(screen.getByRole('link', { name: '요청을 다시 확인하고 실행' })).toBeVisible();

    const input = { ...mockStore.jobs[seeded]!.input, docKey: 'doc_retry' } satisfies JobCreate;
    mockStore.uploads.doc_retry = { name: 'manual.pdf', uploaded: true };
    query.setQueryData(queryKeys.submittedInput(seeded), input);
    query.setQueryData(queryKeys.job(seeded), { ...mockStore.jobs[seeded]!.job });
    await user.click(await screen.findByRole('button', { name: '같은 입력으로 다시 실행' }));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/jobs\/job_mock_/),
    );
    query.clear();
  });

  it('승인된 작업은 BMS의 그 설비로 잇는다', async () => {
    setJob({
      status: 'approved',
      device: { name: 'PM', site: 'main', floor: '3F', deviceId: 'dev_1' },
    });
    const { query } = renderAt(`/jobs/${seeded}`);
    expect(await screen.findByRole('link', { name: 'BMS로 →' })).toHaveAttribute(
      'href',
      expect.stringContaining('dev_1'),
    );
    query.clear();
  });

  it('없는 작업이면 오류와 다시 시도를 보인다', async () => {
    const { query } = renderAt('/jobs/job_none');
    expect(await screen.findByRole('alert')).toHaveTextContent('작업을 찾을 수 없습니다.');
    query.clear();
  });
});
