'use strict';
// Approve a tester's phone for real SMS codes, or list and remove approvals.
//
//   node scripts/local-authorize-phone.cjs 08012345678
//   node scripts/local-authorize-phone.cjs --remove 08012345678
//   node scripts/local-authorize-phone.cjs --list
//
// The running test server reads this list for every message, so no restart is needed. A number
// that is not on it can never be sent an SMS by the test profile.
const fs = require('node:fs');
const path = require('node:path');

const state = path.join(process.env.LOCALAPPDATA || '', 'MonieNaija', 'sms-test');
const file = path.join(state, 'otp-authorized-phones.json');

function normalize(input) {
  const digits = String(input ?? '').replace(/[\s()+-]/g, '');
  const local = /^(?:234|0)?([789]\d{9})$/.exec(digits)?.[1];
  if (!local) throw new Error('Give a Nigerian mobile number, for example 08012345678.');
  return '+234' + local;
}

function update(phones, args) {
  if (args[0] === '--list') return phones;
  if (args[0] === '--remove') {
    const phone = normalize(args[1]);
    return phones.filter((item) => item !== phone);
  }
  return [...new Set([...phones, normalize(args[0])])];
}

if (require.main === module) {
  try {
    if (!process.env.LOCALAPPDATA || !fs.existsSync(state))
      throw new Error('Start the test server once before approving phones.');
    let phones = [];
    if (fs.existsSync(file)) {
      phones = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!Array.isArray(phones)) throw new Error('The approved phone list is damaged.');
    }
    const next = update(phones, process.argv.slice(2));
    // Replace in one step so the server never reads a half-written list.
    fs.writeFileSync(file + '.tmp', JSON.stringify(next, null, 2));
    fs.renameSync(file + '.tmp', file);
    console.log(
      `${next.length} approved phone(s): ` + next.map((p) => '0' + p.slice(4)).join(', '),
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

module.exports = { normalize, update };
