import { defineConfig, mergeConfig } from 'vitest/config';
import path from 'node:path';
import vite from './vite.config.ts';
export default mergeConfig(
  vite,
  defineConfig({
    // 시험 더블(MSW)은 tests/msw에 두고 제품 코드(src/)에서는 쓰지 않는다
    resolve: { alias: { '@tests': path.resolve('tests') } },
    define: { 'import.meta.env.VITE_API_BASE': JSON.stringify('http://localhost/api') },
    test: {
      environment: 'jsdom',
      setupFiles: ['tests/setup.ts'],
      include: ['src/**/*.test.{ts,tsx}'],
      coverage: {
        provider: 'v8',
        include: ['src/**/*.{ts,tsx}'],
        exclude: ['src/**/*.test.{ts,tsx}', 'src/types/**', 'src/main.tsx', 'src/vite-env.d.ts'],
        // 전체 소스 기준(실제 값 바로 아래). CI는 pnpm test --coverage로 이 문턱을 검사한다. 시험을 더할 때마다 올린다
        thresholds: { lines: 75, statements: 73, functions: 72, branches: 65 },
      },
      pool: 'forks',
    },
  }),
);
