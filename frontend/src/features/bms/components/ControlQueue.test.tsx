import { fireEvent, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/shared/api/errors';
import { setMockRole } from '@tests/msw/handlers';
import { renderWithClient } from '@tests/bms/render';
import type { ControlRequest } from '../control/control-types';
import { ControlQueue } from './ControlQueue';

const request: ControlRequest = {
  id: 'cr_1',
  origin: 'manual',
  diagnosisRef: null,
  version: 1,
  deviceId: 'dev_1',
  deviceName: 'PM-01',
  floorId: '3F',
  command: { type: 'modbus.write', name: 'reset', register: 40001, address: 0, fc: 6, value: 1 },
  reason: '점검',
  impact: '최대 수요전력 기록만 0',
  evidence: [],
  requestedAt: '2026-11-21T05:00:00Z',
  expiresAt: null,
  audit: [],
  status: 'pending',
  decidedAt: null,
  execution: 'not-connected',
  risk: 'high',
};

function queue(onDecide: (...args: unknown[]) => Promise<void>, requests = [request]) {
  return renderWithClient(
    <ControlQueue
      requests={requests}
      state="ready"
      error={null}
      notice={null}
      floors={[]}
      tab="pending"
      onTabChange={vi.fn()}
      highlightId={null}
      onDecide={onDecide}
      onRetry={vi.fn()}
      onDismissNotice={vi.fn()}
    />,
  );
}

/** 역할(G1)을 받아 승인 버튼이 켜질 때까지 */
async function approveButton() {
  const button = screen.getByRole('button', { name: '승인' });
  await waitFor(() => expect(button).toBeEnabled());
  return button;
}

async function approve() {
  fireEvent.click(await approveButton());
  fireEvent.click(screen.getByRole('button', { name: '승인 확정' }));
  await screen.findByRole('button', { name: '승인' });
}

describe('제어 승인 대기열', () => {
  it('실패한 결정을 다시 보내면 같은 멱등 키를 쓰고, 오류는 코드별 사용자 문장으로 보인다', async () => {
    const onDecide = vi
      .fn()
      .mockRejectedValue(new ApiError({ kind: 'http', status: 409, code: 'NOT_APPROVED' }));
    queue(onDecide);
    await approve();
    expect(screen.getByText('승인되지 않은 제어 요청이라 실행할 수 없습니다.')).toBeVisible();
    await approve();
    const [first, second] = onDecide.mock.calls;
    expect(first[3]).toBeTruthy();
    expect(second[3]).toBe(first[3]);
  });

  it('결정을 바꾸면 새 키를 쓴다', async () => {
    const onDecide = vi.fn().mockRejectedValue(new ApiError({ kind: 'network' }));
    queue(onDecide);
    await approve();
    fireEvent.click(screen.getByRole('button', { name: '거절' }));
    fireEvent.click(screen.getByRole('button', { name: '거절 확정' }));
    await screen.findByRole('button', { name: '거절' });
    const [first, second] = onDecide.mock.calls;
    expect(second[3]).not.toBe(first[3]);
  });

  it('행과 확인 단계에 영향 · 설비 · 명령 · 위험도를 다시 말하고, 버튼은 행 제목과 이어진다', async () => {
    queue(vi.fn());
    expect(screen.getByText('영향: 최대 수요전력 기록만 0')).toBeVisible();
    const button = await approveButton();
    expect(button).toHaveAccessibleDescription(/PM-01/);
    fireEvent.click(button);
    const confirm = screen.getByText(/PM-01에 .* 명령을 실행합니다\(위험 높음\)/);
    expect(confirm).toHaveTextContent('영향: 최대 수요전력 기록만 0');
    expect(screen.getByRole('button', { name: '승인 확정' })).toHaveAccessibleDescription(
      /명령을 실행합니다/,
    );
  });

  it('승인하면 확인 문구로, 돌아가면 승인 버튼으로, 실패하면 오류 문장으로 포커스가 간다', async () => {
    const onDecide = vi
      .fn()
      .mockRejectedValue(new ApiError({ kind: 'http', status: 503, code: null }));
    queue(onDecide);
    fireEvent.click(await approveButton());
    await waitFor(() => expect(screen.getByText(/명령을 실행합니다/)).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: '돌아가기' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '승인' })).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: '거절' }));
    fireEvent.click(screen.getByRole('button', { name: '돌아가기' }));
    await waitFor(() => expect(screen.getByRole('button', { name: '거절' })).toHaveFocus());

    fireEvent.click(screen.getByRole('button', { name: '승인' }));
    fireEvent.click(screen.getByRole('button', { name: '승인 확정' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
    expect(document.activeElement).not.toBe(document.body);
  });

  it('결정이 끝나 행이 빠지면 다음 행으로 포커스를 옮긴다', async () => {
    const second = { ...request, id: 'cr_2', deviceName: 'PM-02' };
    // 부모처럼 결정한 제안을 승인됨으로 바꿔 대기 목록에서 뺀다
    function Harness() {
      const [list, setList] = useState<ControlRequest[]>([request, second]);
      return (
        <ControlQueue
          requests={list}
          state="ready"
          error={null}
          notice={null}
          floors={[]}
          tab="pending"
          onTabChange={vi.fn()}
          highlightId={null}
          onDecide={async (req) => {
            await Promise.resolve();
            setList((prev) =>
              prev.map((r) => (r.id === req.id ? { ...r, status: 'approved' } : r)),
            );
          }}
          onRetry={vi.fn()}
          onDismissNotice={vi.fn()}
        />
      );
    }
    renderWithClient(<Harness />);
    const [first] = await screen.findAllByRole('button', { name: '승인' });
    await waitFor(() => expect(first).toBeEnabled());
    fireEvent.click(first!);
    fireEvent.click(screen.getByRole('button', { name: '승인 확정' }));
    await waitFor(() => expect(document.getElementById('bms-cq-row-cr_2')).toHaveFocus());
  });

  it('멤버에게는 승인 · 거절 버튼을 끄고 이유를 미리 보인다', async () => {
    setMockRole('member');
    queue(vi.fn());
    const reason = await screen.findByText(
      '관리자만 승인 · 거절할 수 있습니다. 관리자에게 요청하세요.',
    );
    expect(reason).toBeVisible();
    const approveBtn = screen.getByRole('button', { name: '승인' });
    expect(approveBtn).toBeDisabled();
    expect(approveBtn).toHaveAccessibleDescription(/관리자만 승인/);
    expect(screen.getByRole('button', { name: '거절' })).toBeDisabled();
  });

  it('권한 없음(403)이면 다음 할 일을 붙여 보인다', async () => {
    const onDecide = vi.fn().mockRejectedValue(new ApiError({ kind: 'http', status: 403 }));
    queue(onDecide);
    await approve();
    expect(screen.getByRole('alert')).toHaveTextContent('관리자에게 요청하세요');
  });
});
