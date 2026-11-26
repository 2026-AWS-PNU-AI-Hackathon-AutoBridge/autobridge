import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AppErrorBoundary, { isChunkLoadError } from './AppErrorBoundary';

let broken = true;
function Flaky() {
  if (broken) throw new Error('boom');
  return <p>본문</p>;
}

afterEach(() => vi.restoreAllMocks());

describe('앱 오류 경계', () => {
  it('렌더 중 예외가 나면 흰 화면 대신 안내와 다시 시도 버튼을 보인다', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    broken = true;
    render(
      <AppErrorBoundary>
        <Flaky />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('화면을 표시하지 못했습니다.');
    broken = false;
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(screen.getByText('본문')).toBeVisible();
  });

  it('주소(resetKey)가 바뀌면 오류 상태를 비운다', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    broken = true;
    const view = render(
      <AppErrorBoundary resetKey="/a">
        <Flaky />
      </AppErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toBeVisible();
    broken = false;
    view.rerender(
      <AppErrorBoundary resetKey="/b">
        <Flaky />
      </AppErrorBoundary>,
    );
    expect(screen.getByText('본문')).toBeVisible();
  });

  it('지연 로드 실패를 알아본다', () => {
    expect(
      isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: /a.js')),
    ).toBe(true);
    expect(isChunkLoadError(new Error('boom'))).toBe(false);
  });
});
