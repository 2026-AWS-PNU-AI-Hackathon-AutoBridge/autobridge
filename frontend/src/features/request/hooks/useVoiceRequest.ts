import { useEffect, useRef, useState } from 'react';
import { AUDIO_MIME } from '../lib/fileType';

/**
 * 음성 요청 녹음. 녹음을 끝내면 webm 파일을 onRecorded로 넘긴다(올리기 · 글로 바꾸기는 부르는 쪽이 한다).
 * 화면을 떠나면 녹음을 멈추고 마이크를 끄며, 녹음본은 넘기지 않는다.
 */
export function useVoiceRequest(
  onRecorded: (file: File) => void,
  onError: (error: unknown) => void,
) {
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const alive = useRef(true);
  const handlers = useRef({ onRecorded, onError });
  useEffect(() => {
    handlers.current = { onRecorded, onError };
  });
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (recorder.current?.state === 'recording') recorder.current.stop();
      stream.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function start() {
    if (!navigator.mediaDevices || !MediaRecorder.isTypeSupported(AUDIO_MIME))
      throw Error('이 브라우저는 음성 녹음을 지원하지 않습니다. Chrome에서 다시 시도해 주세요.');
    const media = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.current = media;
    const rec = new MediaRecorder(media, { mimeType: AUDIO_MIME });
    recorder.current = rec;
    const chunks: BlobPart[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = () => {
      media.getTracks().forEach((t) => t.stop());
      if (!alive.current) return;
      handlers.current.onRecorded(new File(chunks, 'request.webm', { type: AUDIO_MIME }));
    };
    rec.start();
    setRecording(true);
  }

  /** 녹음 중이면 끝내고, 아니면 마이크를 열어 녹음을 시작한다 */
  async function toggle() {
    if (recording) {
      if (recorder.current?.state === 'recording') recorder.current.stop();
      setRecording(false);
      return;
    }
    try {
      await start();
    } catch (e) {
      handlers.current.onError(e);
    }
  }

  return { recording, toggle };
}
