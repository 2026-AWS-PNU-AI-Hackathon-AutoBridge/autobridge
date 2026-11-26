// 시험 전후 정리 — 이름이 "E2E"로 시작하는 설비(e2eName)를 로컬 저장소 · 게이트웨이에서 지운다
// (scripts/local_cleanup.py, 로컬 전용). 등록부 · 연동 시험을 몇 번 돌려도 설비가 늘지 않는다.
import { execFileSync } from 'node:child_process';
import path from 'node:path';

export default function cleanup() {
  const ai = path.resolve(import.meta.dirname, '../../../ai');
  try {
    const out = execFileSync('uv', ['run', '--frozen', 'python', '../scripts/local_cleanup.py'], {
      cwd: ai,
      encoding: 'utf8',
      timeout: 60_000,
    });
    console.log(out.trim().split('\n').at(-1));
  } catch (error) {
    console.warn('시험 설비를 정리하지 못했습니다 (uv · 로컬 저장소 확인):', String(error));
  }
}
