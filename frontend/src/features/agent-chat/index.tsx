import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { client, request, writeHeaders } from '@/shared/api/client';
import { useApiMutation, useJob } from '@/shared/api/queries';
import { isTerminal } from '@/shared/lib/jobStatus';
import { useIdempotencyKey } from '@/shared/hooks/useIdempotencyKey';
import { Button, ErrorBox } from '@/shared/ui';
import type { Schema } from '@/types/api';
import { chatFailureText, parseChatResult } from './parseChatResult';
import styles from './chat.module.css';
export default function AgentDrawer({
  onClose,
  open = true,
}: {
  onClose: () => void;
  open?: boolean;
}) {
  const loc = useLocation();
  const [prompt, setPrompt] = useState('');
  const [turns, setTurns] = useState<{ id: string; prompt: string }[]>([]);
  const input = useRef<HTMLTextAreaElement>(null);
  const key = useIdempotencyKey();
  const action = useApiMutation(({ body, key }: { body: Schema<'ChatRequest'>; key: string }) =>
    request(
      (signal) => client.POST('/v1/chat', { params: { header: writeHeaders(key) }, body, signal }),
      { idempotent: true },
    ),
  );
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    // 대화 창이 열려 있으면 Esc로 닫는다
    const onKey = (event: KeyboardEvent) => {
      // 프로필 메뉴처럼 먼저 Esc를 받은 곳이 있으면(defaultPrevented) 대화창은 그대로 둔다
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  async function send() {
    if (!prompt.trim() || action.isPending) return;
    const question = prompt.trim();
    const result = await action.mutateAsync({
      body: {
        prompt: question,
        jobId: loc.pathname.match(/jobs\/([^/]+)/)?.[1] ?? null,
        deviceId: new URLSearchParams(loc.search).get('device'),
        screen: loc.pathname.includes('review') ? 'review' : 'bms',
      },
      key: key.get(),
    });
    key.reset();
    setTurns((prev) => [...prev, { id: result.jobId, prompt: question }]);
    setPrompt('');
    input.current?.focus();
  }
  return (
    <aside className={styles.chat} aria-label="AI 챗봇 대화">
      <header className={styles.header}>
        <div>
          <span className={styles.eyebrow}>AUTOBRIDGE AI</span>
          <h2>AI 어시스턴트</h2>
        </div>
        <button type="button" className={styles.close} aria-label="AI 대화 닫기" onClick={onClose}>
          ×
        </button>
      </header>
      <p className={styles.context}>현재 화면의 작업과 설비를 참고해 답변합니다.</p>
      <div className={styles.messages} role="log" aria-label="대화 내역" aria-live="polite">
        {!turns.length && (
          <div className={styles.welcome}>
            <h3>무엇을 도와드릴까요?</h3>
            <p>설비 상태나 연동 작업에 대해 질문해 보세요.</p>
            <button
              type="button"
              onClick={() => {
                setPrompt('현재 확인이 필요한 설비를 알려줘');
                key.reset();
                input.current?.focus();
              }}
            >
              확인이 필요한 설비는?
            </button>
            <button
              type="button"
              onClick={() => {
                setPrompt('설비 연동 절차를 설명해줘');
                key.reset();
                input.current?.focus();
              }}
            >
              설비 연동 절차 알아보기
            </button>
          </div>
        )}
        {turns.map((turn) => (
          <ChatTurn key={turn.id} {...turn} />
        ))}
      </div>
      <form
        className={styles.composer}
        onSubmit={(event) => {
          event.preventDefault();
          void send().catch(() => {});
        }}
      >
        <ErrorBox error={action.error} />
        <textarea
          ref={input}
          rows={3}
          placeholder="AI에게 질문하세요…"
          // 보내는 동안에도 포커스를 잃지 않게 disabled 대신 읽기 전용으로 둔다
          readOnly={action.isPending}
          aria-busy={action.isPending}
          aria-label="Agent 질문"
          value={prompt}
          onChange={(e) => {
            setPrompt(e.target.value);
            key.reset();
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              void send().catch(() => {});
            }
          }}
        />
        <div className={styles.sendRow}>
          <span>Enter 전송 · Shift+Enter 줄바꿈</span>
          <Button type="submit" primary disabled={!prompt.trim() || action.isPending}>
            {action.isPending ? '전송 중…' : '질문 보내기'}
          </Button>
        </div>
      </form>
    </aside>
  );
}

function ChatTurn({ id, prompt }: { id: string; prompt: string }) {
  const job = useJob(id);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [job.data?.status]);
  const stopped = isTerminal(job.data?.status ?? '');
  const chat = parseChatResult(job.data?.result);
  return (
    <div className={styles.turn}>
      <div className={styles.user}>
        <strong>나</strong>
        <p>{prompt}</p>
      </div>
      <div className={styles.assistant}>
        <strong>AutoBridge AI</strong>
        {job.error ? (
          <ErrorBox error={job.error} />
        ) : chat ? (
          <>
            <p>{chat.answer}</p>
            {chat.evidence.map((e, i) => (
              <blockquote key={i}>
                p.{e.page} · {e.text}
              </blockquote>
            ))}
          </>
        ) : stopped ? (
          <p>{chatFailureText(job.data?.result, job.data?.error)}</p>
        ) : (
          <p role="status">답변을 준비하고 있습니다…</p>
        )}
      </div>
      <div ref={end} />
    </div>
  );
}
