import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import examples from '@contracts/examples.json';
import { server } from '@tests/msw/server';
import type { Schema } from '@/types/api';
import { renderWithClient } from '@tests/bms/render';
import { testSummaryFromApi } from '../model/tests';
import { ServerTests } from './ServerTests';

const D1 = examples.public.D1.response;
const D2 = examples.public.D2.response;

const report = {
  jobId: 'job_1',
  deviceName: 'PM-07',
  result: 'fail',
  checkedAt: '2026-11-21T05:00:00Z',
  evidenceUrl: null,
};

const view = () => renderWithClient(<ServerTests />);

function serve(summary: Record<string, unknown>) {
  server.use(
    http.get('http://localhost/api/v1/tests/summary', () => HttpResponse.json(summary)),
    http.get('http://localhost/api/v1/tests/regression', () => HttpResponse.json(D2)),
  );
}

describe('/records — D1 작업별 보고서', () => {
  it('reports가 비면 검색 · 필터 · 근거 칸을 숨기고 "보고서 없음"을 알린다', async () => {
    serve({ ...D1, reports: [] });
    view();
    expect(await screen.findByText(/보고서 없음/)).toBeInTheDocument();
    expect(screen.queryByLabelText('검사 기록 검색')).toBeNull();
    expect(screen.queryByLabelText('검사 결과 필터')).toBeNull();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('계약 reports를 그대로 읽어 표 · 검색 · 필터 · 근거를 보여 준다', async () => {
    expect(
      testSummaryFromApi({ ...D1, reports: [report] } as Schema<'TestSummary'>).reports,
    ).toEqual([
      {
        jobId: 'job_1',
        deviceName: 'PM-07',
        passed: false,
        checkedAt: '2026-11-21T05:00:00Z',
        evidenceUrl: null,
      },
    ]);
    serve(D1);
    view();
    // 계약 예시: job_01JD3R… · PM-01 · pass
    const search = await screen.findByLabelText('검사 기록 검색');
    expect(screen.getByRole('rowheader', { name: /job_01JD3R/ })).toBeInTheDocument();
    expect(screen.getByRole('cell', { name: 'PM-01' })).toBeInTheDocument();
    // 근거 주소가 없으면 그 작업 진행 화면으로
    expect(screen.getByRole('link', { name: /작업 진행 · 로그 보기/ })).toHaveAttribute(
      'href',
      '/jobs/job_01JD3R0A2B3C4D5E6F7G8H9J0K',
    );
    await userEvent.type(search, 'PM-99');
    expect(screen.getByText('조건에 맞는 검사 기록이 없습니다.')).toBeInTheDocument();
    await userEvent.clear(search);
    await userEvent.selectOptions(screen.getByLabelText('검사 결과 필터'), 'fail');
    expect(screen.queryByRole('rowheader', { name: /job_01JD3R/ })).toBeNull();
    expect(screen.queryByText(/보고서 없음/)).toBeNull();
  });

  it('근거 주소(evidenceUrl)가 있으면 그 주소를 새 창으로 연다', async () => {
    serve({ ...D1, reports: [{ ...report, evidenceUrl: 'https://example.test/e.json' }] });
    view();
    expect(await screen.findByRole('link', { name: /시험 근거 열기/ })).toHaveAttribute(
      'href',
      'https://example.test/e.json',
    );
  });

  it('불러오지 못하면 알리고, 다시 시도로 다시 부른다', async () => {
    let calls = 0;
    server.use(
      http.get('http://localhost/api/v1/tests/summary', () => {
        calls += 1;
        return calls === 1
          ? HttpResponse.json(
              { title: '서버 오류', status: 500 },
              { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
            )
          : HttpResponse.json(D1);
      }),
      http.get('http://localhost/api/v1/tests/regression', () => HttpResponse.json(D2)),
    );
    view();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      '서버 시험 결과를 불러오지 못했습니다',
    );
    await userEvent.click(screen.getByRole('button', { name: '다시 시도' }));
    expect(await screen.findByLabelText('검사 기록 검색')).toBeInTheDocument();
  });
});
