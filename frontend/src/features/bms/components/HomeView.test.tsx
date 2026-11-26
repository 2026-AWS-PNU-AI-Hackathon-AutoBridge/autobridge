import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderWithClient } from '@tests/bms/render';
import { BmsDashboard } from './BmsDashboard';

vi.mock('./BuildingView', () => ({ BuildingView: () => <div>건물 뷰</div> }));

function home(go = vi.fn()) {
  renderWithClient(
    <BmsDashboard view="home" onViewChange={go} homeExtra={<div>연동 요청 카드</div>} />,
  );
  return go;
}

describe('홈 (MSW 시험 더블의 C1 · C2 · E3 · E5)', () => {
  it('설비 검색 · 운영 요약을 먼저 보여 주고, 3D 건물은 펼칠 때만 그린다', async () => {
    home();
    expect(await screen.findByLabelText('설비 검색')).toBeVisible();
    expect(screen.getByText('연동 요청 카드')).toBeVisible();
    expect(screen.getByRole('heading', { name: /지금 확인할 일/ })).toBeVisible();
    expect(screen.queryByText('건물 뷰')).not.toBeInTheDocument();
    const details = screen.getByText('건물 위치로 설비 찾기').closest('details')!;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    expect(screen.getByText('건물 뷰')).toBeInTheDocument();
  });

  it('지표: 전력량은 누적값이라 말하고, C2를 받으면 건물 순시 전력을 보인다', async () => {
    home();
    expect(await screen.findByText('누적 전력량')).toBeInTheDocument();
    expect(screen.queryByText('이번 달 전력량')).toBeNull();
    const power = screen.getByRole('button', { name: /건물 순시 전력/ });
    expect(await within(power).findByText(/전력미터 1\/1대 값 기준/)).toBeInTheDocument();
  });

  it('주요 지표를 누르면 현황 화면으로, 승인 대기 제어를 누르면 진단 · 제어로 간다', async () => {
    const go = home();
    fireEvent.click(await screen.findByRole('button', { name: /건물 순시 전력/ }));
    expect(go).toHaveBeenCalledWith('monitor');
    // 계약 예시 E3에 대기 중 제안 1건 — 대기열로 간다
    const waiting = screen.getByRole('button', { name: /승인 대기 제어/ });
    expect(await within(waiting).findByText('1')).toBeInTheDocument();
    fireEvent.click(waiting);
    expect(go).toHaveBeenCalledWith('diagnosis');
  });

  it('할 일 · 알림: 대기 중 제안과 E5 알림을 보이고, 알림에서 대기열로 간다', async () => {
    const go = home();
    expect(await screen.findByText(/제어 요청 승인 대기 · PM-01 MAX DEMAND W RESET/)).toBeVisible();
    expect(await screen.findByText(/역률 경보 · 역률 0.89/)).toBeVisible();
    const notices = screen.getByRole('heading', { name: '알림' }).closest('section')!;
    // 링크 이름은 보이는 글 뒤에 설비 · 작업을 붙여 알림마다 구별된다
    const toQueue = within(notices).getByRole('button', { name: /^대기열: / });
    expect(toQueue).toHaveTextContent('대기열');
    fireEvent.click(toQueue);
    expect(go).toHaveBeenCalledWith('diagnosis');
  });
});
