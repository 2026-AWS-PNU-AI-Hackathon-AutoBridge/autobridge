// 산출물 미리보기: B4(GET /jobs/{id}/artifacts)가 준 실제 파일 내용을 화면용으로 바꾼다.
// 텍스트 · JSON · CSV는 내용을, 그 밖(PDF 등)은 파일 정보만 보여 준다. 값을 다시 만들지 않는다.

export type ArtifactPreview =
  | { kind: 'json'; text: string; truncated: boolean }
  | { kind: 'csv'; headers: string[]; rows: string[][]; total: number }
  | { kind: 'text'; text: string; truncated: boolean }
  | { kind: 'file'; fileName: string; mime: string; size: number };

/** 화면에 그릴 최대 줄 수 · 글자 수(큰 파일에서 브라우저가 멈추지 않게) */
export const PREVIEW_MAX_ROWS = 200;
export const PREVIEW_MAX_CHARS = 200_000;

/** RFC 4180 CSV(따옴표 · 쉼표 · 줄바꿈 포함 칸). 앞의 BOM은 버린다 */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) {
      if (c === '"' && src[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function extOf(fileName: string): string {
  const m = /\.([a-z0-9]+)$/i.exec(fileName);
  return m?.[1]?.toLowerCase() ?? '';
}

const TEXT_EXT = new Set(['txt', 'md', 'yaml', 'yml', 'xml', 'log', 'py', 'ts', 'js']);

/** 파일 이름 · Content-Type · 내용으로 미리보기 형식을 정한다 */
export function previewArtifact(
  fileName: string,
  mime: string,
  bytes: Uint8Array,
): ArtifactPreview {
  const ext = extOf(fileName);
  const type = mime.toLowerCase();
  const isJson = ext === 'json' || type.includes('json');
  const isCsv = ext === 'csv' || type.includes('text/csv');
  const isText = isJson || isCsv || TEXT_EXT.has(ext) || type.startsWith('text/');
  if (!isText) return { kind: 'file', fileName, mime: mime || '알 수 없음', size: bytes.length };
  const text = new TextDecoder('utf-8').decode(bytes);
  if (isJson) {
    try {
      const pretty = JSON.stringify(JSON.parse(text), null, 2);
      return {
        kind: 'json',
        text: pretty.slice(0, PREVIEW_MAX_CHARS),
        truncated: pretty.length > PREVIEW_MAX_CHARS,
      };
    } catch {
      // JSON이 아니면 글자 그대로 보여 준다
    }
  }
  if (isCsv) {
    const [headers = [], ...rows] = parseCsv(text);
    return { kind: 'csv', headers, rows: rows.slice(0, PREVIEW_MAX_ROWS), total: rows.length };
  }
  return {
    kind: 'text',
    text: text.slice(0, PREVIEW_MAX_CHARS),
    truncated: text.length > PREVIEW_MAX_CHARS,
  };
}

/** 파일 크기 표시 */
export function formatBytes(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}
