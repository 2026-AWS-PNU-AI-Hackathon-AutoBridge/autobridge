import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { delay, http, HttpResponse } from 'msw';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { server } from '@tests/msw/server';
import AgentDrawer from './index';

function renderDrawer(onClose = vi.fn()) {
  const query = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={query}>
      <MemoryRouter initialEntries={['/bms']}>
        <AgentDrawer onClose={onClose} />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return { query, onClose };
}

Element.prototype.scrollIntoView = () => {};

describe('AI 대화', () => {
  it('보내는 동안 입력칸이 포커스를 잃지 않고(읽기 전용 · 바쁨) 끝나면 비워진다', async () => {
    server.use(
      http.post('*/v1/chat', async () => {
        await delay(50);
        return HttpResponse.json({ jobId: 'job_chat_1', status: 'queued' }, { status: 202 });
      }),
      http.get('*/v1/jobs/job_chat_1', () =>
        HttpResponse.json({
          jobId: 'job_chat_1',
          type: 'chat',
          status: 'failed',
          step: null,
          result: null,
          error: { code: 'ThrottlingException', message: 'rate' },
        }),
      ),
    );
    const user = userEvent.setup();
    const { query } = renderDrawer();
    const input = screen.getByRole('textbox', { name: 'Agent 질문' });
    expect(input).toHaveFocus();
    await user.type(input, '경보 설비는?{Enter}');
    expect(input).toHaveAttribute('readonly');
    expect(input).toHaveAttribute('aria-busy', 'true');
    expect(input).toHaveFocus();
    await waitFor(() => expect(input).not.toHaveAttribute('readonly'));
    expect(input).toHaveValue('');
    expect(input).toHaveFocus();
    expect(await screen.findByText(/오류 코드 ThrottlingException/)).toHaveTextContent('잠시 뒤');
    query.clear();
  });

  it('Esc로 닫는다. 다른 곳이 먼저 Esc를 받았으면 닫지 않는다', async () => {
    const user = userEvent.setup();
    const { query, onClose } = renderDrawer();
    const stop = (e: KeyboardEvent) => e.preventDefault();
    window.addEventListener('keydown', stop, true);
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    window.removeEventListener('keydown', stop, true);
    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
    query.clear();
  });
});
