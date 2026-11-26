import fs from 'node:fs';
import js from '@eslint/js';
import ts from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';
import imports from 'eslint-plugin-import';
import a11y from 'eslint-plugin-jsx-a11y';
import globals from 'globals';

// 기능 폴더끼리는 서로 가져오지 않는다(공통 코드는 src/shared로)
const features = fs
  .readdirSync('src/features', { withFileTypes: true })
  .filter((d) => d.isDirectory())
  .map((d) => d.name);

export default ts.config(
  {
    ignores: ['node_modules/**', 'dist/**', 'coverage/**', 'src/types/schema.d.ts'],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}', 'tests/**/*.ts', '*.ts'],
    settings: {
      'import/resolver': {
        typescript: {
          project: ['./tsconfig.app.json', './tsconfig.node.json'],
          noWarnOnMultipleProjects: true,
        },
      },
    },
    plugins: { 'react-hooks': hooks, import: imports },
    rules: {
      ...hooks.configs['recommended-latest'].rules,
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
      'import/no-restricted-paths': [
        'error',
        {
          zones: [
            { target: './src/shared', from: './src/features' },
            { target: './src/shared', from: './src/app' },
            { target: './src/types', from: './src/shared' },
            { target: './src/features', from: './src/app' },
            { target: './src/types', from: './src/features' },
            { target: './src/types', from: './src/app' },
            ...features.flatMap((a) =>
              features
                .filter((b) => b !== a)
                .map((b) => ({ target: `./src/features/${a}`, from: `./src/features/${b}` })),
            ),
          ],
        },
      ],
    },
    languageOptions: { globals: globals.browser },
  },
  {
    files: ['src/**/*.tsx'],
    ...a11y.flatConfigs.recommended,
    rules: {
      ...a11y.flatConfigs.recommended.rules,
      // 대화 상자 · 방금 펼친 입력란은 첫 요소에 포커스를 준다(WAI-ARIA 대화 상자 권고)
      'jsx-a11y/no-autofocus': 'off',
    },
  },
  {
    files: ['scripts/*.mjs', '*.ts', 'tests/e2e/**/*.ts'],
    languageOptions: { globals: globals.node },
  },
);
