import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { server } from '@tests/msw/server';
import { mockStore, problem } from '@tests/msw/handlers';
import { renderRoutes } from '@tests/render';
import { queryKeys } from '@/shared/api/client';
import RequestPage from './RequestPage';
import { FILE_RULE_MESSAGE } from './lib/fileType';

const pdf = () => new File(['%PDF-1.4 test'], 'manual.pdf', { type: 'application/pdf' });

function renderPage() {
  const user = userEvent.setup({ applyAccept: false });
  const view = renderRoutes('/request', [
    { path: '/request', element: <RequestPage /> },
    { path: '/jobs/:jobId', element: <p>처리 진행 화면</p> },
  ]);
  return { user, ...view };
}

/** 설비 이름 · 매뉴얼 · 요청 문장 · 호스트를 채우고 요청을 확정해 해석 완료까지 간다 */
async function fillAndInterpret(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText('설비 이름 *'), 'PM-테스트');
  await user.upload(screen.getByLabelText('매뉴얼 파일 선택'), pdf());
  expect(await screen.findByText(/manual\.pdf · 100% 업로드 완료/)).toBeVisible();
  await user.type(screen.getByLabelText('원하는 연동 요청 *'), '전압, 전류를 연결해 줘');
  await user.keyboard('{Enter}');
  expect(await screen.findByText('✓ 요청 이해 완료')).toBeVisible();
  await user.type(screen.getByLabelText('IP / 호스트'), '127.0.0.1');
}

afterEach(() => sessionStorage.clear());

describe('연동 요청 화면', () => {
  it('빠진 칸이 있으면 칸마다 오류를 잇고 첫 칸으로 포커스를 옮긴다', async () => {
    const { user, query } = renderPage();
    const start = screen.getByRole('button', { name: '연동 시작 →' });
    // 아직 시작할 수 없지만 키보드로 닿고 누를 수 있다
    expect(start).toHaveAttribute('aria-disabled', 'true');
    expect(start).toBeEnabled();
    await user.clear(screen.getByLabelText('층 *'));
    await user.click(start);

    const name = screen.getByLabelText('설비 이름 *');
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toBeRequired();
    expect(name).toHaveAccessibleDescription('설비 이름을 입력해 주세요.');
    expect(screen.getByLabelText('층 *')).toHaveAccessibleDescription('층을 입력해 주세요.');
    expect(screen.getByLabelText('매뉴얼 파일 선택')).toHaveAccessibleDescription(
      '매뉴얼 파일을 올려 주세요.',
    );
    expect(screen.getByLabelText('원하는 연동 요청 *')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('IP / 호스트')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText(/필수: 설비 이름 · 층 · 매뉴얼 업로드 · 요청 문장/)).toBeVisible();

    // 고치면 그 칸의 오류가 바로 사라진다
    await user.type(name, 'PM-01');
    expect(name).not.toHaveAttribute('aria-invalid');
    query.clear();
  });

  it('받지 않는 파일 · 여러 파일은 업로드하지 않고 한 곳에서만 알린다', async () => {
    const { user, query } = renderPage();
    await user.upload(
      screen.getByLabelText('매뉴얼 파일 선택'),
      new File(['x'], 'manual.docx', { type: 'application/msword' }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(FILE_RULE_MESSAGE);
    expect(screen.getAllByRole('alert')).toHaveLength(1);

    const drop = screen.getByText('매뉴얼 PDF · Excel · BACnet CSV').closest('div')!;
    fireEvent.drop(drop, { dataTransfer: { files: [pdf(), pdf()] } });
    expect(screen.getByRole('alert')).toHaveTextContent('한 번에 한 개만');

    // 확장자와 파일 종류가 다르면 막는다
    await user.upload(
      screen.getByLabelText('매뉴얼 파일 선택'),
      new File(['x'], 'manual.pdf', { type: 'image/png' }),
    );
    expect(await screen.findByText('확장자와 파일 종류가 맞지 않습니다.')).toBeVisible();
    expect(screen.getByRole('button', { name: '업로드 다시 시도' })).toBeVisible();
    query.clear();
  });

  it('업로드 실패를 알리고 다시 시도할 수 있다', async () => {
    let puts = 0;
    server.use(
      http.put('*/__mock/upload/:docKey', () => {
        puts += 1;
        return new HttpResponse(null, { status: 500 });
      }),
    );
    const { user, query } = renderPage();
    await user.upload(screen.getByLabelText('매뉴얼 파일 선택'), pdf());
    expect(
      await screen.findByText('파일 업로드가 실패했습니다. 다시 시도해 주세요.'),
    ).toBeVisible();
    server.resetHandlers();
    await user.click(screen.getByRole('button', { name: '업로드 다시 시도' }));
    expect(await screen.findByText(/업로드 완료/)).toBeVisible();
    expect(puts).toBe(1);
    // 제거하면 문서가 비고 요청 확정도 다시 막힌다
    await user.click(screen.getByRole('button', { name: '제거' }));
    expect(screen.queryByText(/업로드 완료/)).toBeNull();
    query.clear();
  });

  it('Enter로 확정해야 해석하고, 추천 값을 미리 켜며, 문장을 고치면 다시 확정을 기다린다', async () => {
    const { user, query } = renderPage();
    const text = screen.getByLabelText('원하는 연동 요청 *');
    await user.type(text, '전압 연결');
    await user.click(screen.getByRole('button', { name: '요청 확정' }));
    // 문서 없이 확정하면 버튼이 꺼져 있어 아무 일도 없다 — Enter로는 이유를 알린다
    await user.click(text);
    await user.keyboard('{Enter}');
    expect(screen.getByRole('alert')).toHaveTextContent('매뉴얼 업로드가 완료된 뒤');

    await user.upload(screen.getByLabelText('매뉴얼 파일 선택'), pdf());
    await screen.findByText(/업로드 완료/);
    await user.click(screen.getByRole('button', { name: '예시 문장' }));
    await user.click(screen.getByRole('button', { name: '요청 확정' }));
    expect(await screen.findByText('✓ 요청 이해 완료')).toBeVisible();
    const panel = screen.getByRole('complementary', { name: '요청 이해 결과' });
    expect(panel).toHaveAttribute('data-interpretation-state', 'ready');
    const chips = within(within(panel).getByRole('group', { name: '연결할 값' }));
    const volt = chips.getByRole('button', { name: /평균 전압/ });
    expect(volt).toHaveAttribute('aria-pressed', 'true');
    await user.click(volt);
    expect(volt).toHaveAttribute('aria-pressed', 'false');
    expect(within(panel).getByText('REST 연동 프로그램')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'B · BACnet만' }));
    expect(within(panel).getByText('BACnet 게이트웨이 매핑')).toBeVisible();
    // 매뉴얼 기본값 채우기: 근거 쪽을 함께 보인다
    await user.click(screen.getByRole('button', { name: '매뉴얼 기본값 채우기' }));
    expect(screen.getByText(/^근거 p\./)).toBeVisible();

    await user.type(text, ' 더');
    expect(panel).toHaveAttribute('data-interpretation-state', 'waiting');
    query.clear();
  });

  it('되묻기 질문에 답하고, 전압을 모두 끄면 전압 종류 질문과 답을 지운다', async () => {
    const { user, query } = renderPage();
    await fillAndInterpret(user);
    const panel = screen.getByRole('complementary', { name: '요청 이해 결과' });
    const voltKind = within(panel).getByRole('combobox', { name: /되묻기 답: "전압"/ });
    expect(within(panel).getByText(/질문 \d+개 남음/)).toBeVisible();
    await user.selectOptions(voltKind, 'volt_ll');
    expect(voltKind).toHaveValue('volt_ll');
    await user.selectOptions(voltKind, '');
    await user.selectOptions(voltKind, 'volt_avg');
    await user.click(within(panel).getByRole('button', { name: /평균 전압/ }));
    expect(within(panel).queryByRole('combobox', { name: /되묻기 답: "전압"/ })).toBeNull();
    query.clear();
  });

  it('통신 방식을 바꾸면 그 방식의 칸을 보인다', async () => {
    const { user, query } = renderPage();
    const transport = screen.getByLabelText('통신 방식');
    await user.selectOptions(transport, 'modbus_rtu');
    expect(screen.queryByLabelText('IP / 호스트')).toBeNull();
    await user.selectOptions(screen.getByLabelText('패리티'), 'even');
    expect(screen.getByLabelText('패리티')).toHaveValue('even');
    expect(screen.getByLabelText('국번')).toBeVisible();
    await user.selectOptions(transport, 'bacnet_ip');
    expect(screen.getByLabelText('장치 번호')).toBeVisible();
    await user.click(screen.getByLabelText('저장된 결과 쓰지 않고 새로 실행'));
    expect(screen.getByLabelText('저장된 결과 쓰지 않고 새로 실행')).not.toBeChecked();
    query.clear();
  });

  it('브라우저가 녹음을 못 하면 이유를 알린다', async () => {
    const { user, query } = renderPage();
    await user.click(screen.getByRole('button', { name: '음성 요청' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('음성 녹음을 지원하지 않습니다');
    query.clear();
  });

  it('음성으로 요청하면 녹음을 올려 글로 바꿔 요청 문장에 넣는다', async () => {
    const stop = vi.fn();
    class FakeRecorder {
      static isTypeSupported = () => true;
      state = 'inactive';
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = 'recording';
      }
      stop() {
        this.state = 'inactive';
        this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) });
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeRecorder);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => Promise.resolve({ getTracks: () => [{ stop }] }) },
    });
    const { user, query } = renderPage();
    await user.click(screen.getByRole('button', { name: '음성 요청' }));
    await user.click(await screen.findByRole('button', { name: '녹음 종료' }));
    await waitFor(() =>
      expect(screen.getByLabelText('원하는 연동 요청 *')).toHaveValue(
        '3층 분전반 미터 전압이랑 전류 연결해 줘',
      ),
    );
    expect(stop).toHaveBeenCalled();
    vi.unstubAllGlobals();
    Reflect.deleteProperty(navigator, 'mediaDevices');
    query.clear();
  });

  it('다 채우고 시작하면 작업(A4)을 만들고 입력을 기억한 채 처리 진행으로 간다', async () => {
    const { user, query } = renderPage();
    await fillAndInterpret(user);
    await user.type(screen.getByLabelText('제조사'), '  LS ELECTRIC ');
    const start = screen.getByRole('button', { name: '연동 시작 →' });
    expect(start).not.toHaveAttribute('aria-disabled');
    await user.click(start);
    await waitFor(() =>
      expect(screen.getByTestId('location')).toHaveTextContent(/^\/jobs\/job_mock_/),
    );
    const jobId = screen.getByTestId('location').textContent!.split('/')[2]!;
    const saved = mockStore.jobs[jobId]!;
    expect(saved.input.device).toMatchObject({ name: 'PM-테스트', vendor: 'LS ELECTRIC' });
    expect(saved.input.wanted.length).toBeGreaterThan(0);
    expect(query.getQueryData(queryKeys.submittedInput(jobId))).toMatchObject({
      request: '전압, 전류를 연결해 줘',
    });
    query.clear();
  });

  it('작업을 만들지 못하면 요약 영역에 한 번만 알린다', async () => {
    server.use(
      http.post('http://localhost/api/v1/jobs', () =>
        HttpResponse.json(
          problem(400, 'VALIDATION_FAILED', '설비 이름·요청·업로드를 확인해 주세요.'),
          {
            status: 400,
            headers: { 'Content-Type': 'application/problem+json' },
          },
        ),
      ),
    );
    const { user, query } = renderPage();
    await fillAndInterpret(user);
    await user.click(screen.getByRole('button', { name: '연동 시작 →' }));
    const panel = screen.getByRole('complementary', { name: '요청 이해 결과' });
    expect(await within(panel).findByRole('alert')).toHaveTextContent('확인해 주세요');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByTestId('location')).toHaveTextContent('/request');
    query.clear();
  });
});
