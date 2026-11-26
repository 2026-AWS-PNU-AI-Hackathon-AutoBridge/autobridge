import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { createRef } from 'react';
import {
  Button,
  StatusBadge,
  Notice,
  Shell,
  ErrorBox,
  Loading,
  Empty,
  Toast,
  PointValue,
  DataTable,
  ConfirmDialog,
} from './index';
import { ApiError } from '@/shared/api/errors';
describe('shared components', () => {
  it('normal display and confirmation action', () => {
    let calls = 0;
    render(
      <Shell title="검토">
        <Button primary>시작</Button>
        <StatusBadge status="review">확인 필요</StatusBadge>
        <Notice>안내</Notice>
        <PointValue name="전압" value={230} unit="V" />
        <DataTable label="포인트" headers={['이름']} rows={[['전압']]} />
        <ConfirmDialog title="최종 승인" onConfirm={() => calls++}>
          확인
        </ConfirmDialog>
      </Shell>,
    );
    expect(screen.getByText('확인 필요')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: '최종 승인' }));
    fireEvent.click(screen.getByRole('button', { name: '확정' }));
    expect(calls).toBe(1);
  });
  it('error, empty, loading and unmeasured states', () => {
    render(
      <>
        <ErrorBox
          error={
            new ApiError({
              kind: 'http',
              title: '연결 실패',
              status: 503,
              code: 'INTERNAL',
              requestId: 'req_test',
            })
          }
          retry={() => {}}
        />
        <Empty>새 요청</Empty>
        <Loading />
        <Toast message="저장됨" />
        <PointValue name="정확도" value={0} unit="%" measured={false} />
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('req_test');
    expect(screen.getByText('측정 전')).toBeVisible();
    expect(screen.getByRole('button', { name: '다시 시도' })).toBeVisible();
  });
  it('확정이 실패하면 오류 상자로, 오류 상자가 없으면 여는 버튼으로 포커스를 옮긴다', async () => {
    const box = createRef<HTMLDivElement>();
    const { rerender } = render(
      <>
        <ErrorBox error={null} ref={box} />
        <ConfirmDialog
          title="승인하고 연결"
          confirmLabel="승인하고 연결"
          describedBy="why"
          failureFocus={box}
          onConfirm={() => Promise.reject(Error('거절'))}
        >
          확인
        </ConfirmDialog>
        <p id="why">이유</p>
      </>,
    );
    const [opener] = screen.getAllByRole('button', { name: '승인하고 연결' });
    expect(opener).toHaveAccessibleDescription('이유');
    fireEvent.click(opener!);
    fireEvent.click(screen.getAllByRole('button', { name: '승인하고 연결' })[1]!);
    // 오류 상자가 아직 없으면 여는 버튼으로
    await waitFor(() => expect(opener).toHaveFocus());
    rerender(
      <>
        <ErrorBox error={Error('승인 실패')} ref={box} />
        <ConfirmDialog
          title="승인하고 연결"
          confirmLabel="승인하고 연결"
          failureFocus={box}
          onConfirm={() => Promise.reject(Error('거절'))}
        >
          확인
        </ConfirmDialog>
      </>,
    );
    fireEvent.click(screen.getAllByRole('button', { name: '승인하고 연결' })[0]!);
    fireEvent.click(screen.getAllByRole('button', { name: '승인하고 연결' })[1]!);
    await waitFor(() => expect(screen.getByRole('alert')).toHaveFocus());
  });
});
