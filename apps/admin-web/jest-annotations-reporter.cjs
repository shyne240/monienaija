'use strict';
/**
 * Emits failing Jest suite/test names as GitHub Actions annotations so CI failures are
 * readable through the public check-runs annotations API (job log download requires auth
 * that API-only tooling may not hold). Names only: no assertion messages, fixture data,
 * or environment values. No-op outside GitHub Actions.
 */
class AnnotationsReporter {
  onTestResult(test, result) {
    if (!process.env.GITHUB_ACTIONS) return;
    const file = test.path.split('/').slice(-2).join('/');
    if (result.testExecError) {
      console.log(`::error::FAILED-SUITE ${file} :: ${String(result.testExecError.message || 'suite error').split('\n')[0].slice(0, 200)}`);
    }
    for (const assertion of result.testResults || []) {
      if (assertion.status === 'failed') {
        console.log(`::error::FAILED ${file} :: ${assertion.fullName}`);
      }
    }
  }
  onRunComplete(_contexts, results) {
    if (!process.env.GITHUB_ACTIONS) return;
    console.log(
      `jest summary: suites ${results.numPassedTestSuites} passed, ${results.numFailedTestSuites} failed; ` +
        `tests ${results.numPassedTests} passed, ${results.numFailedTests} failed`,
    );
  }
}
module.exports = AnnotationsReporter;
