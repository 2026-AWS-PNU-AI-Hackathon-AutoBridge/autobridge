// 계약 예시(docs/contracts/examples.json)를 꺼내 쓰는 도구.
import contractExamples from '@contracts/examples.json';

// 계약 예시는 public.<ID>.request|response 모양. 화면은 '<ID>.req' · '<ID>.res' 키로 꺼낸다.
const examples = contractExamples.public as Record<
  string,
  { request?: unknown; response?: unknown }
>;
export const copy = <T>(key: string): T => {
  const [id, kind] = key.split('.');
  const value = examples[id]?.[kind === 'req' ? 'request' : 'response'];
  if (value === undefined) {
    throw new Error(`계약 예제 '${key}'가 없습니다. CONTRACTS_DIR 설정을 확인하세요.`);
  }
  return structuredClone(value) as T;
};
export const sample = <T>(key: string) => copy<T>(key);
export const clock = () => new Date().toISOString();
