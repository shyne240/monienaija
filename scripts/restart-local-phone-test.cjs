'use strict';
// Stops the local test server cleanly, copies its database aside, starts it again with the
// current code and waits until it answers. Only processes that run this test's own two scripts are
// ever stopped. Any phone numbers given are approved for test SMS codes.
//
//   node scripts/restart-local-phone-test.cjs [phone ...]
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const state = path.join(process.env.LOCALAPPDATA || '', 'MonieNaija', 'sms-test');
const data = path.join(state, 'postgres');
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Process ids whose command line runs one of the two test scripts. */
function ownProcesses(rows) {
  return rows
    .filter((row) => /^node(\.exe)?$/i.test(row.Name || ''))
    .filter((row) =>
      /[\\/ "](local-sms-config-server|local-phone-https)\.cjs/.test(row.CommandLine || ''),
    )
    .map((row) => row.ProcessId);
}

function listening(host, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host, port });
    const done = (value) => {
      socket.destroy();
      resolve(value);
    };
    socket.setTimeout(1000, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function main(phones) {
  if (process.platform !== 'win32' || !fs.existsSync(path.join(state, 'local-secrets.json')))
    throw new Error('This is for the configured Windows test computer only.');

  console.log('1 of 4  Stopping the test server...');
  const query = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      'ConvertTo-Json -Compress @(Get-CimInstance Win32_Process -Filter "Name=\'node.exe\'" | Select-Object ProcessId,Name,CommandLine)',
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  if (query.status !== 0) throw new Error('Windows would not list the running programs.');
  const pids = ownProcesses([].concat(JSON.parse(query.stdout.trim() || '[]')));
  // The database is asked to finish its work first, so nothing is cut off half-written.
  if (await listening('127.0.0.1', 55432)) {
    const pgCtl = path.join(
      root,
      'node_modules/@embedded-postgres/windows-x64/native/bin/pg_ctl.exe',
    );
    const stopped = spawnSync(pgCtl, ['stop', '-D', data, '-m', 'fast', '-w', '-t', '60'], {
      stdio: 'ignore',
      windowsHide: true,
    });
    if (stopped.status !== 0)
      throw new Error('The test database did not stop cleanly. Nothing was changed.');
  }
  for (const pid of pids) spawnSync('taskkill', ['/pid', String(pid), '/f'], { stdio: 'ignore' });
  for (const [host, port] of [
    ['127.0.0.1', 3100],
    ['127.0.0.1', 5173],
    ['192.168.0.125', 8443],
  ])
    for (let tries = 0; await listening(host, port); tries++) {
      if (tries > 20)
        throw new Error(`Another program is using port ${port}. Nothing was changed.`);
      await wait(500);
    }

  console.log('2 of 4  Saving a copy of the test records...');
  if (fs.existsSync(data)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    fs.cpSync(data, path.join(state, 'backups', stamp), { recursive: true });
  }

  console.log('3 of 4  Starting it again. This can take two or three minutes...');
  const started = spawnSync(
    process.execPath,
    [path.join('scripts', 'start-local-phone-test.cjs')],
    {
      cwd: root,
      stdio: 'inherit',
    },
  );
  if (started.status !== 0) throw new Error('The test server could not be started.');
  const deadline = Date.now() + 6 * 60 * 1000;
  while (!(await listening('127.0.0.1', 5173)) || !(await listening('192.168.0.125', 8443))) {
    if (Date.now() > deadline)
      throw new Error(`It did not become ready. Details: ${path.join(state, 'server-errors.log')}`);
    await wait(2000);
  }

  console.log('4 of 4  Approving test phones...');
  for (const phone of phones)
    spawnSync(process.execPath, [path.join('scripts', 'local-authorize-phone.cjs'), phone], {
      cwd: root,
      stdio: 'inherit',
    });
  console.log('\nREADY. Admin Web: http://127.0.0.1:5173');
  console.log('Staff sign-in details: ' + path.join(state, 'staff-access.txt'));
}

if (require.main === module)
  main(process.argv.slice(2)).catch((error) => {
    console.error('\nNOT READY: ' + error.message);
    process.exitCode = 1;
  });

module.exports = { ownProcesses };
