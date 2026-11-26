import { useEffect, useRef } from 'react';
import AgentDrawer from '@/features/agent-chat';
import styles from './AppLayout.module.css';

type Props = {
  open: boolean;
  onOpen: () => void;
  onClose: () => void;
  /** 좁은 화면: 대화창이 화면을 덮으므로 모달 대화 상자로 연다(뒤쪽 inert는 AppLayout이 준다) */
  modal: boolean;
};

/** 오른쪽 아래 AI 대화 버튼과 대화창 */
export function ChatDock({ open, onOpen, onClose, modal }: Props) {
  const launcher = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // 닫히면 연 버튼으로 포커스를 돌려준다. 좁은 화면에서는 열려 있는 동안 버튼이 숨어 있으므로
  // 다시 보이게 그린 뒤(효과 안에서) 옮긴다
  useEffect(() => {
    if (wasOpen.current && !open) launcher.current?.focus();
    wasOpen.current = open;
  }, [open]);

  const label = open ? '대화 닫기' : 'AI에게 묻기';
  return (
    <>
      <button
        ref={launcher}
        type="button"
        className={styles.chatLauncher}
        aria-expanded={open}
        aria-controls="agent-chat-panel"
        aria-label={label}
        title={label}
        onClick={() => (open ? onClose() : onOpen())}
      >
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <path d="M20 11.5a8 8 0 0 1-8 8H5l-3 2v-10a9 9 0 0 1 18 0Z" />
          <path d="M7 10h10M7 14h6" />
        </svg>
      </button>
      <div
        id="agent-chat-panel"
        data-open={open}
        aria-hidden={!open}
        inert={!open}
        className={styles.chatDock}
        {...(modal && open ? { role: 'dialog', 'aria-modal': true, 'aria-label': 'AI 대화' } : {})}
      >
        <AgentDrawer onClose={onClose} open={open} />
      </div>
    </>
  );
}
