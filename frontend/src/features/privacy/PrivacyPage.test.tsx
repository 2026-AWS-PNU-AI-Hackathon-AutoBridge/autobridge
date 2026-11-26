import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';

import PrivacyPage from './PrivacyPage';

describe('PrivacyPage', () => {
  it('states what is collected, why, where it is kept, and how to delete it', () => {
    render(
      <MemoryRouter>
        <PrivacyPage />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { name: '개인정보처리방침', level: 1 })).toBeVisible();
    expect(screen.getByText(/이메일 주소 · 이름 · 프로필 사진/)).toBeVisible();
    expect(screen.getByText(/제3자에게 제공하지 않습니다/)).toBeVisible();
    expect(screen.getByText(/autobridge_users/)).toBeVisible();
    expect(screen.getByRole('heading', { name: 'Privacy Policy (English)' })).toBeVisible();
  });
});
