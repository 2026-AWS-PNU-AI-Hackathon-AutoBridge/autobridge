import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataTable } from './index';

function sizes(scrollWidth: number, clientWidth: number) {
  vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(scrollWidth);
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(clientWidth);
}

describe('스크롤되는 표', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('넘치면 이름 붙은 영역이 되어 Tab으로 닿는다', () => {
    sizes(800, 390);
    render(<DataTable label="버전 기록" headers={['버전']} rows={[['1']]} />);
    const region = screen.getByRole('region', { name: '버전 기록' });
    expect(region).toHaveAttribute('tabindex', '0');
    expect(region).toContainElement(screen.getByRole('table'));
  });

  it('넘치지 않으면 Tab 순서와 랜드마크를 늘리지 않는다', () => {
    sizes(390, 390);
    render(<DataTable label="버전 기록" headers={['버전']} rows={[['1']]} />);
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getByRole('table').parentElement).not.toHaveAttribute('tabindex');
  });
});
