import { Component, type ErrorInfo, type ReactNode } from 'react';

const RELOAD_KEY = 'autobridge.chunk-reload';

/** 배포로 지난 화면 묶음 파일이 없어졌거나 네트워크가 끊겨 지연 로드가 실패한 경우 */
export function isChunkLoadError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === 'ChunkLoadError' ||
    /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(
      error.message,
    )
  );
}

/** 지연 로드 실패는 한 번만 새로고침한다(같은 탭에서 1분 안에 다시 실패하면 안내 화면을 보인다) */
function reloadOnce(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY));
    if (Date.now() - last < 60_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

type Props = {
  children: ReactNode;
  /** 이 값이 바뀌면(예: 주소) 오류 상태를 비우고 다시 그린다 */
  resetKey?: string;
};
type State = { error: Error | null };

/**
 * 렌더 중 예외로 화면 전체가 비지 않게 막는다. 앱 최상위와 본문(라우트)에 하나씩 두고,
 * 본문 쪽은 주소가 바뀌면(resetKey) 오류 상태를 비운다. key로 다시 만들면 건물 운영 화면의 상태가 사라져서다.
 */
export default class AppErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    if (isChunkLoadError(error) && reloadOnce()) return;
    if (import.meta.env.DEV) console.error('[화면 오류]', error, info.componentStack);
  }

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkLoadError(error);
    return (
      <div className="ab-content" role="alert">
        <header className="ab-pagehead">
          <h1 tabIndex={-1}>
            {chunk ? '새 버전을 불러오지 못했습니다.' : '화면을 표시하지 못했습니다.'}
          </h1>
        </header>
        <p>
          {chunk
            ? '앱이 업데이트되었거나 네트워크가 잠시 끊겼습니다. 새로고침하면 최신 화면을 불러옵니다.'
            : '일시적인 문제일 수 있습니다. 다시 시도하거나 새로고침해 주세요.'}
        </p>
        <div className="ab-actions">
          {!chunk && (
            <button
              type="button"
              className="ab-button"
              onClick={() => this.setState({ error: null })}
            >
              다시 시도
            </button>
          )}
          <button
            type="button"
            className="ab-button primary"
            onClick={() => window.location.reload()}
          >
            새로고침
          </button>
        </div>
      </div>
    );
  }
}
