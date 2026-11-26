import { client, request, writeHeaders } from '@/shared/api/client';
import type { Schema } from '@/types/api';

export type UploadTicket = Schema<'UploadTicket'>;

/** A1 업로드 티켓. 받은 서명 주소로 파일 본문을 따로 올린다 */
export function createUploadTicket(file: File, contentType: string): Promise<UploadTicket> {
  return request((signal) =>
    client.POST('/v1/uploads', {
      params: { header: writeHeaders() },
      body: { fileName: file.name, contentType, size: file.size },
      signal,
    }),
  );
}

/** 음성 요청: 올린 녹음(audioKey)을 글로 바꾼다 */
export function transcribeVoice(audioKey: string) {
  return request((signal) =>
    client.POST('/v1/voice', {
      params: { header: writeHeaders() },
      body: { audioKey },
      signal,
    }),
  );
}
