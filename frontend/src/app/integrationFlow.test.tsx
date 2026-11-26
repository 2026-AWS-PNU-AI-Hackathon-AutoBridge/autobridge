// 핵심 흐름 통합 시험: 연동 요청 → 처리 진행 → 검토 → 승인 → 위치 지정. 서버는 MSW 시험 더블(tests/msw)이다.
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, it } from 'vitest';
import { mockStore, resetMock } from '@tests/msw/handlers';
import { renderRoutes } from '@tests/render';
import ProgressPage from '@/features/progress';
import RequestPage from '@/features/request';
import ReviewPage from '@/features/review';

beforeEach(() => {
  resetMock();
  sessionStorage.clear();
});

it('연동 요청부터 최종 승인까지 한 흐름으로 이어진다', async () => {
  const user = userEvent.setup();
  const { query } = renderRoutes('/request', [
    { path: '/request', element: <RequestPage /> },
    { path: '/jobs/:jobId', element: <ProgressPage /> },
    { path: '/jobs/:jobId/review', element: <ReviewPage /> },
    { path: '/jobs/:jobId/complete', element: <h1>위치 지정</h1> },
  ]);
  const location = () => screen.getByTestId('location').textContent ?? '';

  // 1. 연동 요청: 설비 · 매뉴얼 · 요청 문장 → 확정(A2) → 연결 정보 → 시작(A4)
  await user.type(screen.getByLabelText('설비 이름 *'), '흐름 시험 미터');
  await user.upload(
    screen.getByLabelText('매뉴얼 파일 선택'),
    new File(['%PDF-1.4'], 'manual.pdf', { type: 'application/pdf' }),
  );
  await screen.findByText(/업로드 완료/);
  await user.type(screen.getByLabelText('원하는 연동 요청 *'), '전압, 전류, 전력량을 연결해 줘');
  await user.keyboard('{Enter}');
  await screen.findByText('✓ 요청 이해 완료');
  await user.type(screen.getByLabelText('IP / 호스트'), '127.0.0.1');
  await user.click(screen.getByRole('button', { name: '연동 시작 →' }));

  // 2. 처리 진행: 처리 중 → (시간이 지나) 검토 대기
  await waitFor(() => expect(location()).toMatch(/^\/jobs\/job_mock_[^/]+$/));
  const jobId = location().split('/')[2]!;
  expect(await screen.findByText('처리 상태를 확인하고 있어요')).toBeVisible();
  mockStore.jobs[jobId]!.created = Date.now() - 20_000;
  await screen.findByText('검토할 준비가 됐어요', {}, { timeout: 5_000 });
  await user.click(screen.getByRole('button', { name: '자동 이동 중지' }));
  await user.click(screen.getByRole('link', { name: '검토 화면으로 →' }));

  // 3. 검토: 확인 필요한 두 항목을 확인한다
  await waitFor(() => expect(location()).toBe(`/jobs/${jobId}/review`));
  expect(await screen.findByText('남은 항목 검토 2건')).toBeVisible();
  for (const label of ['순시 유효전력', '누적 전력량']) {
    await user.click(screen.getByRole('button', { name: new RegExp(label) }));
    await screen.findByRole('heading', { name: `${label}의 근거` });
    await user.click(screen.getByLabelText('근거와 변환 설정을 확인했어요.'));
    await user.click(screen.getByRole('button', { name: '이 항목 확인 완료' }));
    await screen.findByText('항목 검토를 저장했어요.');
  }
  await screen.findByText('남은 항목 검토 0건');

  // 4. 승인: 확인 상자가 설비 · 포인트 수 · 연결 방식을 다시 말한다 → 위치 지정으로
  const opener = screen.getAllByRole('button', { name: '승인하고 연결' })[0]!;
  await waitFor(() => expect(opener).toBeEnabled());
  await user.click(opener);
  const dialog = screen.getByRole('dialog', { name: '승인하고 연결' });
  expect(dialog).toHaveTextContent('흐름 시험 미터(3F)의 포인트 6개');
  expect(dialog).toHaveTextContent('연결 방식: Modbus TCP · 127.0.0.1:5020');
  await user.click(within(dialog).getByRole('button', { name: '승인하고 연결' }));
  expect(await screen.findByRole('heading', { name: '위치 지정' })).toBeVisible();
  expect(location()).toBe(`/jobs/${jobId}/complete`);

  // 서버(시험 더블)에 승인된 작업과 새 설비가 남는다
  expect(mockStore.jobs[jobId]!.job.status).toBe('approved');
  expect(mockStore.devices.some((d) => d.name === '흐름 시험 미터')).toBe(true);
  query.clear();
}, 20_000);
