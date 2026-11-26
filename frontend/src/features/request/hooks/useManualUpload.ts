import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { createUploadTicket, type UploadTicket } from '../api/requests';
import {
  AUDIO_MIME,
  TYPE_MISMATCH_MESSAGE,
  fileProblem,
  manualMime,
  typeMatches,
} from '../lib/fileType';

export type UploadKind = 'manual' | 'audio';

export type UploadHandlers = {
  /** 검사를 통과해 실제로 올리기 시작할 때 부른다(매뉴얼이면 이전 docKey를 비운다) */
  onStart?: () => void;
  /** 본문까지 다 올린 뒤 docKey를 넘긴다. 여기서 던진 오류도 업로드 오류로 보인다 */
  onUploaded: (docKey: string) => unknown;
};

/** 티켓의 서명 주소로 파일 본문을 보낸다. 진행률을 알리고, 실패 · 중단이면 reject한다 */
function putFile(
  ticket: UploadTicket,
  file: File,
  xhrRef: RefObject<XMLHttpRequest | null>,
  onProgress: (percent: number) => void,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhrRef.current = xhr;
    xhr.open(ticket.method, ticket.uploadUrl);
    Object.entries(ticket.headers).forEach(([k, v]) => xhr.setRequestHeader(k, String(v)));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(Error('파일 업로드가 실패했습니다. 다시 시도해 주세요.'));
    xhr.onerror = () => reject(Error('업로드 연결이 끊겼습니다.'));
    xhr.onabort = () => reject(Error('업로드를 멈췄습니다.'));
    xhr.send(file);
  });
}

/**
 * 매뉴얼 · 녹음 파일 업로드: A1 티켓 → 서명 주소로 XHR PUT(진행률) → docKey.
 * 한 번에 하나만 올리고, 화면을 떠나면 진행 중인 업로드를 멈춘다.
 */
export function useManualUpload() {
  const [percent, setPercent] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const busy = useRef(false);
  const xhr = useRef<XMLHttpRequest | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    // StrictMode(개발)는 효과를 붙였다 떼고 다시 붙인다 — 다시 붙을 때 표시를 되돌려야 업로드가 멈추지 않는다
    alive.current = true;
    return () => {
      alive.current = false;
      xhr.current?.abort();
    };
  }, []);

  const upload = useCallback(async (file: File, kind: UploadKind, handlers: UploadHandlers) => {
    if (busy.current) return;
    setError(null);
    const problem = fileProblem(file, kind === 'audio');
    const mime = kind === 'audio' ? AUDIO_MIME : manualMime(file.name);
    if (problem || !mime) {
      setError(Error(problem ?? TYPE_MISMATCH_MESSAGE));
      return;
    }
    busy.current = true;
    setUploading(true);
    setPercent(0);
    handlers.onStart?.();
    try {
      if (!typeMatches(file.type, mime)) throw Error(TYPE_MISMATCH_MESSAGE);
      const ticket = await createUploadTicket(file, mime);
      if (!alive.current) return;
      await putFile(ticket, file, xhr, setPercent);
      xhr.current = null;
      if (!alive.current) return;
      setPercent(100);
      await handlers.onUploaded(ticket.docKey);
    } catch (e) {
      if (alive.current) setError(e);
    } finally {
      xhr.current = null;
      busy.current = false;
      if (alive.current) setUploading(false);
    }
  }, []);

  return { percent, uploading, error, setError, upload };
}
