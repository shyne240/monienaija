/**
 * Memory-bounded Agent fixture profile for the existing disposable, socket-only KYC runner.
 * Transpile-only: run the repository's TypeScript checks separately. This changes no fixture,
 * provider, database or network guardrails.
 */
module.exports = {
  ...require('./jest.isolated-kyc.config'),
  transform: {
    '^.+\\.(t|j)s$': [
      'ts-jest',
      {
        tsconfig: { ...require('./tsconfig.json').compilerOptions, isolatedModules: true },
        diagnostics: false,
      },
    ],
  },
};
