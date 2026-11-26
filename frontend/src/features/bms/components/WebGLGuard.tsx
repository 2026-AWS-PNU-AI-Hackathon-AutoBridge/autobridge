import { Component, useSyncExternalStore, type ReactNode } from 'react';

// 3D가 실패해도 BMS 화면 전체가 멈추지 않게 2D로 바꾸는 장치.
// R3F <Canvas fallback>은 <canvas> 자체를 지원하지 않을 때만 쓰이고, WebGL 컨텍스트 생성 실패는 부모로 오류를 던진다.
// 그래서 (1) 그리기 전에 WebGL을 미리 확인하고 (2) 그래도 나는 오류는 경계에서 잡아 2D를 보여 준다.

let cached: boolean | null = null;

function detectWebGL(): boolean {
  if (cached !== null) return cached;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') ?? canvas.getContext('webgl');
    cached = !!gl;
    // 브라우저마다 동시에 쓸 수 있는 WebGL 컨텍스트 수가 정해져 있어 확인용 컨텍스트는 바로 돌려준다
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  } catch {
    cached = false;
  }
  return cached;
}

const noop = () => () => {};

/** WebGL을 쓸 수 있는지(한 번만 확인한다) */
export function useWebGLAvailable(): boolean {
  return useSyncExternalStore(noop, detectWebGL, () => true);
}

type Props = { fallback: ReactNode; children: ReactNode; onError?: (error: unknown) => void };
type State = { failed: boolean };

export class WebGLErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: unknown) {
    this.props.onError?.(error);
  }

  override render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}
