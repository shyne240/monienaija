'use strict';
const fs = require('node:fs'), path = require('node:path'), net = require('node:net');
const { spawn } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const state = path.join(process.env.LOCALAPPDATA, 'MonieNaija', 'sms-test');
function listening(host, port) {
  return new Promise(resolve => {
    const socket = net.connect({ host, port });
    socket.setTimeout(1000);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
    socket.once('timeout', () => { socket.destroy(); resolve(false); });
  });
}
(async () => {
  if (process.platform !== 'win32' || !fs.existsSync(path.join(state, 'local-secrets.json'))) throw new Error('This starter is for the configured Windows test workstation only.');
  for (const service of [
    { host: '127.0.0.1', port: 3100, script: 'local-sms-config-server.cjs', name: 'server' },
    { host: '192.168.0.125', port: 8443, script: 'local-phone-https.cjs', name: 'phone-https' },
  ]) {
    if (await listening(service.host, service.port)) { console.log(service.name + ': already listening'); continue; }
    const out = fs.openSync(path.join(state, service.name + '.log'), 'a');
    const err = fs.openSync(path.join(state, service.name + '-errors.log'), 'a');
    const child = spawn(process.execPath, [path.join('scripts', service.script)], { cwd: root, env: { ...process.env, MONIENAIJA_LOCAL_SMS_CONFIRM: 'local-notification-configuration' }, detached: true, windowsHide: true, stdio: ['ignore', out, err] });
    child.unref(); fs.closeSync(out); fs.closeSync(err);
    fs.writeFileSync(path.join(state, service.name + '.pid'), String(child.pid));
    console.log(service.name + ': started');
  }
  console.log('Allow about one minute for startup. Keep this PC awake and the phone on the same Wi-Fi. This is an isolated test server, not production.');
})().catch(error => { console.error(error.message); process.exitCode = 1; });
