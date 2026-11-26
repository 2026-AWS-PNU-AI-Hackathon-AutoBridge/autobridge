import { defineConfig, mergeConfig } from 'vitest/config';
import path from 'node:path';
import vite from './vite.config.ts';
export default mergeConfig(
  vite,
  defineConfig({
    resolve: { alias: { '@tests': path.resolve('tests') } },
    test: { environment: 'node', include: ['tests/contract/*.test.ts'], pool: 'forks' },
  }),
);
