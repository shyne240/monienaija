import path from 'node:path';

import eslint from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'coverage/**', 'node_modules/**'] },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  prettierConfig,
  {
    files: ['src/**/*.ts', 'test/**/*.ts'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname }
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/consistent-type-imports': 'error'
    }
  },
  /**
   * Agent Mobile had NO lint coverage at all: this config only claimed `src/**` and `test/**` of the
   * backend, so every file under `apps/agent-mobile` was silently unlinted and type-checking was the
   * app's only static gate.
   *
   * It now gets the SAME rule set as the backend, deliberately: the point is to bring the app under
   * the rules the repository already enforces, not to introduce a second opinion or to reformat
   * anything. That is why there is no `prettier`/stylistic rule here and no `--fix` sweep.
   *
   * `projectService` resolves each app's own `tsconfig.json`, so the React/React-Native types the app
   * actually compiles against are the ones the type-aware rules read. The two rules the backend tunes
   * for NestJS/hapi request handlers — `no-floating-promises` and `no-misused-promises` — are the ones
   * that matter most in a UI that fires async work from press handlers, so they are enabled at the
   * same severity rather than relaxed.
   */
  {
    files: [
      'apps/agent-mobile/src/**/*.{ts,tsx}',
      'apps/agent-mobile/__tests__/**/*.{ts,tsx}',
      'apps/agent-mobile/fixture/**/*.{ts,tsx}'
    ],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: path.join(import.meta.dirname, 'apps/agent-mobile')
      }
    },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/consistent-type-imports': 'error'
    }
  }
);
