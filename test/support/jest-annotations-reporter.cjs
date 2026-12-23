'use strict';
/**
 * Emits failing Jest suite/test names as GitHub Actions annotations so CI failures are
 * readable through the public check-runs annotations API (job log download requires auth
 * that API-only tooling may not hold). Mirrors
 * `apps/admin-web/jest-annotations-reporter.cjs`, extended with the first line of each
 * failure message so a timeout names the locator it waited on. First line only, length
 * capped, ANSI stripped, credential-shaped values scrubbed: no stacks, fixture data, or
 * environment values. No-op outside GitHub Actions.
 */
function firstLineScrubbed(value, maxLength) {
  const line = String(value || '')
    // Strip ANSI colour/control sequences Jest embeds in failure messages.
    // eslint-disable-next-line no-control-regex
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (!line) return '';
  return line
    .replace(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/\S+/gi, '[redacted-url]')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(
      /\b(password|passwd|secret|token|api[_-]?key|authorization)\b(\s*[:=]\s*)\S+/gi,
      '$1$2[redacted]',
    )
    .slice(0, maxLength);
}

/** Escape a value for a GitHub Actions workflow command (`::error::...`). */
function escapeCommandData(value) {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

class AnnotationsReporter {
  onTestResult(test, result) {
    if (process.env.GITHUB_ACTIONS !== 'true') return;
    const file = test.path.split('/').slice(-2).join('/');
    if (result.testExecError) {
      const detail = firstLineScrubbed(result.testExecError.message || 'suite error', 200);
      console.log(escapeCommandData(`::error::FAILED-SUITE ${file} :: ${detail}`));
    }
    for (const assertion of result.testResults || []) {
      if (assertion.status === 'failed') {
        const name = String(assertion.fullName || assertion.title || 'unnamed test').slice(0, 300);
        const detail = firstLineScrubbed((assertion.failureMessages || [])[0], 200);
        console.log(
          escapeCommandData(`::error::FAILED ${file} :: ${name}${detail ? ` :: ${detail}` : ''}`),
        );
      }
    }
  }
  onRunComplete(_contexts, results) {
    if (process.env.GITHUB_ACTIONS !== 'true') return;
    const runtimeErrors = results.numRuntimeErrorTestSuites || 0;
    console.log(
      `isolated-pg jest summary: suites ${results.numPassedTestSuites} passed, ` +
        `${results.numFailedTestSuites} failed, ${runtimeErrors} runtime-error; ` +
        `tests ${results.numPassedTests} passed, ${results.numFailedTests} failed`,
    );
    if (results.numFailedTestSuites > 0 || results.numFailedTests > 0 || runtimeErrors > 0) {
      console.log(
        escapeCommandData(
          `::error::isolated-pg: ${results.numFailedTestSuites} failed suite(s), ` +
            `${results.numFailedTests} failed test(s), ${runtimeErrors} runtime-error suite(s) ` +
            'of the isolated PostgreSQL suites (see FAILED annotations above)',
        ),
      );
    }
  }
}
module.exports = AnnotationsReporter;
