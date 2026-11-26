import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { describe, expect, it } from 'vitest';
import { server } from '@tests/msw/server';
import { PREVIEW_MAX_CHARS, parseCsv, previewArtifact } from '@/shared/lib/artifactPreview';
import { useArtifactPreview } from './useArtifactPreview';

const enc = (s: string) => new TextEncoder().encode(s);

describe('산출물 미리보기 — B4 실제 파일', () => {
  it('CSV는 BOM · 따옴표 · 칸 안 쉼표 · 줄바꿈을 읽는다', () => {
    const bom = String.fromCharCode(0xfeff);
    expect(parseCsv(bom + '"a","b"\r\n"1,2","say ""hi"""\r\n"x\ny",3')).toEqual([
      ['a', 'b'],
      ['1,2', 'say "hi"'],
      ['x\ny', '3'],
    ]);
  });

  it('큰 JSON은 들여쓴 뒤 앞부분만 보여 준다', () => {
    const big = previewArtifact(
      'profile.json',
      'application/json',
      enc(JSON.stringify({ rows: 'x'.repeat(PREVIEW_MAX_CHARS) })),
    );
    expect(big).toMatchObject({ kind: 'json', truncated: true });
    expect(big.kind === 'json' && big.text.length).toBe(PREVIEW_MAX_CHARS);
  });
  it('JSON은 보기 좋게, CSV는 표로, 그 밖(PDF)은 파일 정보만', () => {
    expect(previewArtifact('profile.json', 'application/json', enc('{"a":1}'))).toEqual({
      kind: 'json',
      text: '{\n  "a": 1\n}',
      truncated: false,
    });
    expect(previewArtifact('points.csv', 'text/csv', enc('id,unit\nvolt,V\n'))).toEqual({
      kind: 'csv',
      headers: ['id', 'unit'],
      rows: [['volt', 'V']],
      total: 1,
    });
    expect(previewArtifact('연동설정서.pdf', 'application/pdf', enc('%PDF-1.4'))).toEqual({
      kind: 'file',
      fileName: '연동설정서.pdf',
      mime: 'application/pdf',
      size: 8,
    });
  });

  it('B4 주소에서 파일을 받아 미리보기로 바꾸고, 서명 주소가 만료(403)되면 B4를 다시 받는다', async () => {
    let first = true;
    server.use(
      http.get('http://localhost/files/old.csv', () => new HttpResponse(null, { status: 403 })),
      http.get('http://localhost/api/v1/jobs/job_p/artifacts', () => {
        first = false;
        return HttpResponse.json({
          items: [
            { kind: 'points_csv', fileName: 'points.csv', url: 'http://localhost/files/new.csv' },
          ],
        });
      }),
      http.get(
        'http://localhost/files/new.csv',
        () =>
          new HttpResponse('pointId,unit\nvoltage_avg,V', {
            headers: { 'Content-Type': 'text/csv; charset=utf-8' },
          }),
      ),
    );
    const query = new QueryClient();
    const { result } = renderHook(
      () =>
        useArtifactPreview(
          'job_p',
          { kind: 'points_csv', fileName: 'points.csv', url: 'http://localhost/files/old.csv' },
          true,
        ),
      {
        wrapper: ({ children }) => (
          <QueryClientProvider client={query}>{children}</QueryClientProvider>
        ),
      },
    );
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(first).toBe(false);
    expect(result.current.data).toEqual({
      kind: 'csv',
      headers: ['pointId', 'unit'],
      rows: [['voltage_avg', 'V']],
      total: 1,
    });
    query.clear();
  });

  it('승인 전(꺼짐)에는 파일을 받지 않는다', () => {
    const query = new QueryClient();
    const { result } = renderHook(() => useArtifactPreview('job_p', undefined, false), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={query}>{children}</QueryClientProvider>
      ),
    });
    expect(result.current.fetchStatus).toBe('idle');
    query.clear();
  });
});
