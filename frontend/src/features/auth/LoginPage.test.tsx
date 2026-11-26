import { render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import LoginPage from './LoginPage';

function renderLogin(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <LoginPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('로그인 화면', () => {
  it('보던 화면(next)이 있으면 다시 로그인하면 돌아간다고 알린다', () => {
    renderLogin('/login?next=%2Fjobs%2Fjob_1');
    expect(screen.getByRole('status')).toHaveTextContent(
      '로그인이 필요합니다. 다시 로그인하면 보던 화면으로 돌아갑니다.',
    );
  });

  it('홈이나 바깥 주소면 알리지 않는다', () => {
    renderLogin('/login?next=%2F%2Fevil.com');
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('heading', { level: 1 })).toHaveAttribute('tabindex', '-1');
  });
});
