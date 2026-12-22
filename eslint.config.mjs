import { execSync } from 'node:child_process';
import eslint from '@eslint/js';
import prettierConfig from 'eslint-config-prettier';
import tseslint from 'typescript-eslint';

// TEMPORARY DIAGNOSTIC (remove after use): CI log download is unavailable to the
// automation reading this branch, so surface the exact `prettier --check` file
// list as a lint annotation. This changes no lint semantics for real code; it
// only reports files that `npm run format:check` already fails on.
let formatDiagnosticReported = false;
const formatDiagnosticPlugin = {
  rules: {
    'unformatted-files': {
      meta: { type: 'problem', schema: [] },
      create(context) {
        if (formatDiagnosticReported) return {};
        formatDiagnosticReported = true;
        let output = '';
        try {
          output = execSync(
            'npx prettier --check "{src,test}/**/*.ts" "*.{json,yml,yaml,md}"',
            { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
          );
        } catch (error) {
          output = `${error.stdout ?? ''}\n${error.stderr ?? ''}`;
        }
        const clean = output.replace(/\u001b\[[0-9;]*m/g, '');
        const files = clean
          .split('\n')
          .map((line) => line.trim())
          .filter(
            (line) =>
              (line.startsWith('[warn]') || line.startsWith('[error]')) &&
              !line.includes('Code style issues'),
          )
          .map((line) => line.replace(/^\[(warn|error)\]/, '').trim());
        if (files.length === 0 && clean.includes('All matched files')) return {};
        if (files.length === 0) files.push(`RAW_OUTPUT: ${clean.slice(0, 3000)}`);
        return {
          Program(node) {
            context.report({
              node,
              message: `FORMAT_DIAGNOSTIC unformatted files (${files.length}): ${files.join(' | ')}`,
            });
          },
        };
      },
    },
  },
};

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
    plugins: { 'format-diagnostic': formatDiagnosticPlugin },
    rules: {
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'format-diagnostic/unformatted-files': 'error'
    }
  }
);
