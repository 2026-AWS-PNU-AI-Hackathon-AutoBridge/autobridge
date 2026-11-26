import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { server } from '@tests/msw/server';
import { mockStore, problem, resetMock, sample, setMockRole } from '@tests/msw/handlers';
import { renderRoutes } from '@tests/render';
import { readDevicePlacement } from '@/shared/lib/devicePlacement';
import type { Job } from '@/types/api';
import ReviewPage from './ReviewPage';

const seeded = sample<Job>('A5.res').jobId;
const reviewUrl = `/jobs/${seeded}/review`;

beforeEach(() => {
  resetMock();
  sessionStorage.clear();
});

function renderAt(path: string) {
  const user = userEvent.setup();
  const view = renderRoutes(path, [
    { path: '/review', element: <ReviewPage /> },
    { path: '/jobs/:jobId/review', element: <ReviewPage /> },
    { path: '/jobs/:jobId/complete', element: <p>위치 지정 화면</p> },
    { path: '/jobs/:jobId', element: <p>처리 진행 화면</p> },
  ]);
  return { user, ...view };
}

/** 매핑 표에서 포인트를 고른다 */
async function pick(user: ReturnType<typeof userEvent.setup>, label: string) {
  await user.click(screen.getByRole('button', { name: new RegExp(label) }));
}

/** 확인 필요한 두 항목(순시 유효전력 · 누적 전력량)을 확인 완료한다 */
async function reviewAll(user: ReturnType<typeof userEvent.setup>) {
  for (const label of ['순시 유효전력', '누적 전력량']) {
    await pick(user, label);
    await screen.findByRole('heading', { name: `${label}의 근거` });
    await user.click(screen.getByLabelText('근거와 변환 설정을 확인했어요.'));
    await user.click(screen.getByRole('button', { name: '이 항목 확인 완료' }));
    expect(await screen.findByText('항목 검토를 저장했어요.')).toBeVisible();
  }
}

const approveButton = () => screen.getAllByRole('button', { name: '승인하고 연결' })[0]!;

describe('검토 · 승인 화면', () => {
  it('근거를 보이고, 확인 필요 항목이 남아 있으면 승인할 수 없다', async () => {
    const { user, query } = renderAt(reviewUrl);
    expect(await screen.findByRole('heading', { name: '평균 전압의 근거' })).toBeVisible();
    expect(await screen.findByText(/평균 전압 · FC04 float32 · V/)).toBeVisible();
    expect(screen.getByText('남은 항목 검토 2건')).toBeVisible();
    expect(approveButton()).toBeDisabled();

    // 필터 · 검색
    await user.selectOptions(screen.getByLabelText('매핑 필터'), 'review');
    expect(screen.getAllByRole('row')).toHaveLength(3);
    await user.type(screen.getByLabelText('이름 또는 번호 검색'), '없는포인트');
    await user.click(screen.getByRole('button', { name: '검색 초기화' }));
    expect(screen.getAllByRole('row')).toHaveLength(7);

    // 근거 쪽 그림 크게 보기
    await user.click(screen.getByRole('button', { name: '근거 표 크게 보기 ↗' }));
    const dialog = screen.getByRole('dialog', { name: '근거 표 크게 보기' });
    expect(within(dialog).getByRole('img')).toHaveAttribute('alt', expect.stringContaining('근거'));
    await user.click(within(dialog).getByRole('button', { name: '닫기' }));
    query.clear();
  });

  it('변환 설정을 고쳐 사람 수정으로 저장한다', async () => {
    const { user, query } = renderAt(reviewUrl + '?point=power_active_total');
    await screen.findByRole('heading', { name: '순시 유효전력의 근거' });
    await user.click(screen.getByRole('button', { name: '변환 설정 수정' }));
    const scale = screen.getByLabelText('배율');
    expect(scale).toHaveValue(0.001);
    // 편집 중에는 승인할 수 없다
    expect(approveButton()).toBeDisabled();
    await user.clear(scale);
    await user.type(scale, '0.01');
    await user.selectOptions(screen.getByLabelText('두 칸 순서'), 'CDAB');
    await user.click(screen.getByRole('button', { name: '수정 저장' }));
    expect(await screen.findByText('수정 저장 · 사람 수정으로 기록했어요.')).toBeVisible();
    const point = mockStore.jobs[seeded]!.job.points!.find(
      (p) => p.pointId === 'power_active_total',
    )!;
    expect(point).toMatchObject({ reviewStatus: 'edited', transform: { expr: 'raw * 0.01' } });
    expect(point.source.wordOrder).toBe('CDAB');
    query.clear();
  });

  it('항목을 모두 확인하면 승인하고 연결 → 위치 지정으로, 현장 확인 체크를 함께 보낸다', async () => {
    let approved: unknown = null;
    server.events.on('request:start', async ({ request }) => {
      if (request.method === 'POST' && request.url.endsWith('/approve'))
        approved = await request.clone().json();
    });
    const { user, query } = renderAt(reviewUrl);
    await screen.findByRole('heading', { name: '평균 전압의 근거' });
    await reviewAll(user);
    await waitFor(() => expect(approveButton()).toBeEnabled());

    await user.click(screen.getByRole('tab', { name: '현장 확인 항목' }));
    await user.click(screen.getByLabelText('Giga 카운터의 곱셈값'));
    await user.click(approveButton());
    const dialog = screen.getByRole('dialog', { name: '승인하고 연결' });
    // 무엇을 승인하는지 다시 말한다: 설비 · 포인트 수
    expect(dialog).toHaveTextContent('PM-01(3F)의 포인트 6개를 확정하고 현장 연결을 요청합니다.');
    await user.click(within(dialog).getByRole('button', { name: '승인하고 연결' }));
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(`/jobs/${seeded}/complete`),
    );
    expect(approved).toMatchObject({
      siteChecks: expect.arrayContaining([
        { id: 'giga', label: expect.any(String), checked: true },
      ]),
    });
    // 위치 지정 화면이 쓸 초안(새 설비 ID · 포인트 이름)을 남긴다
    expect(readDevicePlacement(seeded)).toMatchObject({
      deviceId: mockStore.jobs[seeded]!.job.device!.deviceId,
      deviceName: 'PM-01',
      pointLabels: expect.arrayContaining(['평균 전압']),
    });
    expect(
      mockStore.devices.some((d) => d.name === 'PM-01' && d.deviceId.startsWith('dev_mock_')),
    ).toBe(true);
    server.events.removeAllListeners();
    query.clear();
  });

  it('승인이 거절되면(409) 오류를 보이고 포커스를 오류 문장으로 옮긴다', async () => {
    server.use(
      http.post('http://localhost/api/v1/jobs/:jobId/approve', () =>
        HttpResponse.json(problem(409, 'CONFLICT', '검토 대기 작업만 승인할 수 있습니다.'), {
          status: 409,
          headers: { 'Content-Type': 'application/problem+json' },
        }),
      ),
    );
    mockStore.jobs[seeded]!.job.reviewLeft = 0;
    const { user, query } = renderAt(reviewUrl);
    await waitFor(() => expect(approveButton()).toBeEnabled());
    await user.click(approveButton());
    const dialog = screen.getByRole('dialog', { name: '승인하고 연결' });
    await user.click(within(dialog).getByRole('button', { name: '승인하고 연결' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('검토 대기 작업만 승인할 수 있습니다.');
    await waitFor(() => expect(alert).toHaveFocus());
    expect(screen.getByTestId('location')).toHaveTextContent(reviewUrl);
    query.clear();
  });

  it('멤버에게는 승인 버튼을 끄고 이유를 미리 보인다', async () => {
    setMockRole('member');
    mockStore.jobs[seeded]!.job.reviewLeft = 0;
    const { query } = renderAt(reviewUrl);
    await screen.findByRole('heading', { name: '평균 전압의 근거' });
    const reason = await screen.findByText(
      '관리자만 최종 승인할 수 있습니다. 관리자에게 요청하세요.',
    );
    expect(reason).toBeVisible();
    expect(approveButton()).toBeDisabled();
    expect(approveButton()).toHaveAccessibleDescription(reason.textContent!);
    query.clear();
  });

  it('실패한 작업은 어느 단계에서 실패했는지와 처리 진행으로 가는 길을 보이고 승인 막대를 그리지 않는다', async () => {
    Object.assign(mockStore.jobs[seeded]!.job, {
      status: 'failed',
      step: 'parse',
      error: { code: 'UNREADABLE', message: '표를 찾지 못했습니다.' },
    });
    const { query } = renderAt(reviewUrl);
    expect(
      await screen.findByRole('heading', { name: '이 작업은 표 읽기 단계에서 실패했습니다' }),
    ).toBeVisible();
    expect(screen.getByText(/표를 찾지 못했습니다\. 처리 진행에서 원인을 보고/)).toBeVisible();
    expect(screen.getByRole('link', { name: '처리 진행에서 원인 보기 →' })).toHaveAttribute(
      'href',
      `/jobs/${seeded}`,
    );
    expect(screen.queryByRole('button', { name: '승인하고 연결' })).toBeNull();
    expect(screen.queryByText('표시할 데이터가 없습니다.')).toBeNull();
    query.clear();
  });

  it('사람 확인이 필요한 작업(needs_human)도 승인할 수 없다고 알린다', async () => {
    Object.assign(mockStore.jobs[seeded]!.job, { status: 'needs_human', step: 'repair' });
    const { query } = renderAt(reviewUrl);
    expect(
      await screen.findByRole('heading', {
        name: '이 작업은 Agent 수리 단계에서 멈춰 사람 확인이 필요합니다',
      }),
    ).toBeVisible();
    query.clear();
  });

  it('처리 중인 작업은 처리 진행으로 안내한다', async () => {
    Object.assign(mockStore.jobs[seeded]!.job, { status: 'running' });
    mockStore.jobs[seeded]!.created = Date.now();
    const { query } = renderAt(reviewUrl);
    expect(await screen.findByText('연동 요청을 처리하고 있어요')).toBeVisible();
    query.clear();
  });

  it('승인된 작업은 읽기 전용이고, 산출물 · 설정서를 미리 보고 내려받는다', async () => {
    Object.assign(mockStore.jobs[seeded]!.job, {
      status: 'approved',
      siteChecks: [{ id: 'swap', label: '두 칸 순서(SWAP)의 실제 설정', checked: true }],
    });
    const { user, query } = renderAt(reviewUrl);
    expect(await screen.findByText('최종 승인 완료 · 읽기 전용')).toBeVisible();
    expect(screen.queryByRole('button', { name: '변환 설정 수정' })).toBeNull();
    expect(screen.getByRole('link', { name: '위치 지정 계속하기 →' })).toBeVisible();

    const tabs = screen.getByRole('tablist', { name: '검토 화면' });
    within(tabs).getByRole('tab', { name: '매핑 표' }).focus();
    await user.keyboard('{ArrowRight}');
    expect(within(tabs).getByRole('tab', { name: '산출물 미리보기' })).toHaveFocus();
    await user.click(await screen.findByRole('button', { name: 'points.csv' }));
    expect(await screen.findByRole('columnheader', { name: /pointId|포인트/ })).toBeVisible();

    await user.keyboard('{End}');
    const checks = screen.getByRole('tab', { name: '현장 확인 항목' });
    await user.click(checks);
    expect(screen.getByText(/승인 때 서버에 저장된 체크입니다/)).toBeVisible();
    expect(screen.getByLabelText('두 칸 순서(SWAP)의 실제 설정')).toBeChecked();
    expect(screen.getByLabelText('두 칸 순서(SWAP)의 실제 설정')).toBeDisabled();

    await user.click(screen.getByRole('tab', { name: '연동 설정서' }));
    expect(screen.getByRole('heading', { name: '연동 설정서 · PM-01' })).toBeVisible();
    expect(screen.getByRole('button', { name: '↓ PDF 내려받기' })).toBeEnabled();
    query.clear();
  });
});

describe('산출물 내려받기', () => {
  afterEach(() => vi.restoreAllMocks());

  it('승인된 작업의 산출물을 ZIP 하나 또는 파일 하나로 내려받는다', async () => {
    Object.assign(mockStore.jobs[seeded]!.job, { status: 'approved' });
    const saved: { name: string; size: number }[] = [];
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => 'blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      saved.push({ name: this.download, size: 0 });
    });
    const { user, query } = renderAt(reviewUrl);
    const zip = await screen.findByRole('button', { name: '↓ 산출물 ZIP' });
    await waitFor(() => expect(zip).toBeEnabled());
    await user.click(zip);
    expect(await screen.findByText('다운로드를 요청했어요.')).toBeVisible();
    expect(saved.map((f) => f.name)).toEqual(['autobridge-artifacts.zip']);

    await user.click(screen.getByRole('tab', { name: '산출물 미리보기' }));
    await user.click(await screen.findByRole('button', { name: '↓ profile.json' }));
    await waitFor(() => expect(saved.map((f) => f.name)).toContain('profile.json'));
    query.clear();
  });

  it('승인 전에는 산출물을 받을 수 없다고 안내한다', async () => {
    const { user, query } = renderAt(reviewUrl);
    await user.click(await screen.findByRole('tab', { name: '산출물 미리보기' }));
    expect(screen.getByText(/최종 승인 뒤 서버가 만든 산출물 파일/)).toBeVisible();
    expect(screen.getByText('최종 승인 후 파일을 내려받을 수 있습니다.')).toBeVisible();
    expect(screen.getByRole('button', { name: '↓ 산출물 ZIP' })).toBeDisabled();
    query.clear();
  });
});

describe('검토 대기 목록(/review)', () => {
  it('검토 대기 작업이 하나면 바로 그 작업을 연다', async () => {
    const { query } = renderAt('/review');
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(reviewUrl));
    query.clear();
  });

  it('여럿이면 고르게 하고, 없으면 다음 할 일을 안내한다', async () => {
    const other = structuredClone(mockStore.jobs[seeded]!);
    other.job.jobId = 'job_other';
    other.job.device = { ...other.job.device!, name: '두 번째 미터' };
    mockStore.jobs.job_other = other;
    const first = renderAt('/review');
    expect(await screen.findByRole('link', { name: /두 번째 미터/ })).toBeVisible();
    first.unmount();
    first.query.clear();

    mockStore.jobs = {};
    const second = renderAt('/review');
    expect(await screen.findByText('검토할 연동 요청이 없어요')).toBeVisible();
    second.query.clear();
  });
});
