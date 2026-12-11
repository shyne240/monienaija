#!/usr/bin/env node
'use strict';

/**
 * ARENA 18 follow-up — assemble the publication bundle from the focused acceptance run.
 *
 * INPUT   docs/integration/evidence/arena18-enrolment-execution/ — the report, JSON and
 *         screenshots written by scripts/arena18-enrolment-execution.cjs.
 * OUTPUT  audit-artifacts/arena18-enrolment-handoff/ — the same artefacts under publication
 *         names, plus a screenshot index.
 *         audit-artifacts/arena18-enrolment-handoff.zip — the archive, whose SHA-256 is printed.
 *
 * The prior run's bundle (audit-artifacts/arena18-enrolment-execution) is left untouched so the
 * earlier evidence stays available; this follow-up publishes its own bundle alongside it.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const EVIDENCE = path.join(ROOT, 'docs/integration/evidence/arena18-enrolment-execution');
const BUNDLE = path.join(ROOT, 'audit-artifacts/arena18-enrolment-handoff');

const json = JSON.parse(
  fs.readFileSync(path.join(EVIDENCE, 'arena18-enrolment-execution.json'), 'utf8'),
);

fs.rmSync(BUNDLE, { recursive: true, force: true });
fs.mkdirSync(BUNDLE, { recursive: true });

const shots = fs
  .readdirSync(EVIDENCE)
  .filter((name) => name.endsWith('.png'))
  .sort();
for (const name of shots) {
  fs.copyFileSync(path.join(EVIDENCE, name), path.join(BUNDLE, name));
}
for (const [from, to] of [
  ['arena18-enrolment-execution.json', 'arena18-enrolment-handoff.json'],
  ['arena18-enrolment-execution.md', 'arena18-enrolment-handoff.md'],
]) {
  fs.copyFileSync(path.join(EVIDENCE, from), path.join(BUNDLE, to));
}

const index = [
  '# ARENA 18 follow-up — approved enrolment hand-off: screenshots',
  '',
  `**Generated:** ${json.generatedAt}`,
  `**Commit under test:** \`${json.commit}\` (branch \`${json.branch}\`)`,
  '',
  '**Checks:** ' +
    `${json.summary.total} total · ${json.summary.pass} passed · ${json.summary.failed} failed · ${json.summary.notRun} not run`,
  `**Screenshots:** ${shots.length}`,
  '',
  '| # | File | Capture |',
  '|---|---|---|',
  ...shots.map(
    (name, index) =>
      `| ${String(index + 1).padStart(2, '0')} | \`${name}\` | ${name.replace(/^\d+-/, '').replace(/\.png$/, '')} |`,
  ),
  '',
].join('\n');
fs.writeFileSync(path.join(BUNDLE, 'SCREENSHOT-INDEX.md'), index);

const zip = path.join(ROOT, 'audit-artifacts/arena18-enrolment-handoff.zip');
fs.rmSync(zip, { force: true });
execFileSync('zip', ['-r', '-q', zip, 'arena18-enrolment-handoff'], {
  cwd: path.join(ROOT, 'audit-artifacts'),
});

const digest = execFileSync('sha256sum', [zip], { cwd: ROOT, encoding: 'utf8' }).trim();
process.stdout.write(`${digest}\n`);
process.stdout.write(
  `${shots.length} screenshots · ${json.summary.pass}/${json.summary.total} checks passed\n`,
);
