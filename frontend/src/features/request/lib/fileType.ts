/** 매뉴얼 · 음성 파일 하나의 크기 한도(계약 A1과 같음) */
export const MAX_UPLOAD_BYTES = 30 * 1024 * 1024;
/** 파일 선택 창에 보일 매뉴얼 확장자 */
export const MANUAL_ACCEPT = '.pdf,.xlsx,.csv';
/** 음성 요청 녹음 형식 */
export const AUDIO_MIME = 'audio/webm';
export const FILE_RULE_MESSAGE = 'PDF·XLSX·CSV, 파일당 1바이트~30MB를 선택해 주세요.';
export const TYPE_MISMATCH_MESSAGE = '확장자와 파일 종류가 맞지 않습니다.';

const MANUAL_MIME = {
  pdf: 'application/pdf',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

/** 매뉴얼 파일 이름의 확장자 → 업로드할 MIME. 받지 않는 확장자면 null */
export function manualMime(fileName: string): string | null {
  const ext = /\.([a-z0-9]+)$/i.exec(fileName)?.[1]?.toLowerCase();
  return ext && ext in MANUAL_MIME ? MANUAL_MIME[ext as keyof typeof MANUAL_MIME] : null;
}

/** 올릴 수 없는 파일이면 사용자에게 보일 이유를, 올릴 수 있으면 null을 돌려준다 */
export function fileProblem(file: { name: string; size: number }, audio = false): string | null {
  if (file.size < 1 || file.size > MAX_UPLOAD_BYTES) return FILE_RULE_MESSAGE;
  if (!audio && !manualMime(file.name)) return FILE_RULE_MESSAGE;
  return null;
}

/**
 * 브라우저가 알린 파일 종류(File.type)가 확장자로 정한 MIME과 맞는지 본다. 브라우저가 종류를 모르면(빈 값 ·
 * octet-stream) 통과시키고, CSV는 Windows가 붙이는 `application/vnd.ms-excel`도 받는다.
 */
export function typeMatches(browserType: string, mime: string): boolean {
  if (!browserType || browserType === 'application/octet-stream') return true;
  if (browserType === mime) return true;
  return mime === 'text/csv' && browserType === 'application/vnd.ms-excel';
}
