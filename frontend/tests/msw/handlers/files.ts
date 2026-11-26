// 계약 밖의 시험 더블 주소: 업로드 PUT, 산출물 파일, 로그인.
import { http, HttpResponse } from 'msw';
import { makeFiles } from '../artifacts';
import { persist, store } from './store';

export const fileHandlers = [
  // A1 시험 더블이 준 업로드 주소
  http.put('*/__mock/upload/:docKey', ({ params }) => {
    const upload = store.uploads[String(params.docKey)];
    if (!upload) return new HttpResponse(null, { status: 404 });
    upload.uploaded = true;
    persist();
    return new HttpResponse(null, { status: 200 });
  }),
  // B4 시험 더블이 준 산출물 주소
  http.get('*/__mock/artifact/:jobId/:file', ({ params }) => {
    const rec = store.jobs[String(params.jobId)];
    if (!rec || !['approved', 'done'].includes(rec.job.status))
      return new HttpResponse(null, { status: 403 });
    const file = makeFiles(rec.job, rec.input, rec.version).find((f) => f.name === params.file);
    if (!file) return new HttpResponse(null, { status: 404 });
    return new HttpResponse(file.data, {
      headers: {
        'Content-Type': file.mime,
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      },
    });
  }),
  // 시험 더블 로그인(G1)
  http.post('*/__mock/login', async ({ request }) => {
    const body = (await request.json()) as { role: 'admin' | 'member' };
    store.role = body.role;
    persist();
    return HttpResponse.json({ ok: true });
  }),
];
