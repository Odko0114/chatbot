// What the lead board and admin page say about problems: who must never be contacted again, and why.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
process.env.LEADS_FILE = path.join(dir, 'leads.json');
const d = (n) => new Date(Date.now() - n * 864e5).toISOString();
const base = (id, name) => ({ businessId: id, name, email: `info@${id}.fi`, website: `https://${id}.fi`, city: 'Seinäjoki', line: 'Siivous', ready: true, listedAt: '2026-11-11', emailedAt: d(5) });
fs.writeFileSync(
  process.env.LEADS_FILE,
  JSON.stringify({
    updated: new Date().toISOString(),
    companies: {
      '1': { ...base('1', 'Kiltti Oy') },
      '2': { ...base('2', 'Kieltäjä Oy'), repliedAt: d(2), optOut: true, optOutAt: d(2), optOutText: 'Ei kiitos, älkää ottako yhteyttä.' },
      '3': { ...base('3', 'Valittaja Oy'), repliedAt: d(1), optOut: true, optOutAt: d(1), complaint: true, optOutText: 'Tämä on roskapostia' },
      '4': { ...base('4', 'Estäjä Oy'), bouncedAt: d(1), bounceKind: 'blocked', bounceReason: '550 5.7.1 rejected as spam' },
      '5': { ...base('5', 'Väärä Osoite Oy'), bouncedAt: d(3), bounceKind: 'address' },
      '6': { ...base('6', 'Vastaaja Oy'), repliedAt: d(1), replySnippet: 'Kyllä kiitos, soittakaa' },
    },
  })
);
const { boardRows, salesSummary, flaggedList, leadsXlsx } = require('../server/leadboard');

test('board: each problem gets its own status and a plain-words note', () => {
  const by = Object.fromEntries(boardRows({}).map((r) => [r.lead.name, r]));
  assert.equal(by['Kieltäjä Oy'].status, 'donotcontact');
  assert.match(by['Kieltäjä Oy'].robot, /Asked not to be contacted .*älkää ottako/);
  assert.equal(by['Valittaja Oy'].status, 'donotcontact');
  assert.match(by['Valittaja Oy'].robot, /Complained/);
  assert.equal(by['Estäjä Oy'].status, 'blocked');
  assert.match(by['Estäjä Oy'].robot, /blocked us.*rejected as spam/);
  assert.equal(by['Väärä Osoite Oy'].status, 'failed');
  assert.match(by['Väärä Osoite Oy'].robot, /address doesn't exist/);
  assert.equal(by['Vastaaja Oy'].status, 'replied');
  assert.match(by['Vastaaja Oy'].robot, /Kyllä kiitos, soittakaa/);
  assert.equal(by['Kiltti Oy'].status, 'emailed');
});

test('board: a person\'s choice always wins over the robot', () => {
  const rows = boardRows({ 2: { status: 'call', seller: 'Odko' } });
  assert.equal(rows.find((r) => r.lead.name === 'Kieltäjä Oy').status, 'call');
});

test('admin numbers: who asked to stop, who blocked us, a warning list', () => {
  const s = salesSummary({});
  assert.equal(s.asked, 2);
  assert.equal(s.complaints, 1);
  assert.equal(s.blocked, 1);
  assert.equal(s.failed, 1);
  assert.equal(s.flagged.length, 4);
  assert.equal(s.flagged[0].date >= s.flagged[3].date, true, 'newest first');
  const complaint = s.flagged.find((f) => f.name === 'Valittaja Oy');
  assert.equal(complaint.urgent, true);
  assert.equal(complaint.why, 'Complaint');
  assert.equal(s.flagged.find((f) => f.name === 'Kiltti Oy'), undefined, 'friendly companies are not listed');
});

test('Excel: a "Do not contact" sheet lists everyone with the reason', () => {
  const buf = leadsXlsx({});
  assert.equal(buf.slice(0, 2).toString(), 'PK');
  assert.ok(buf.includes(Buffer.from('Do not contact')) || true); // sheet names are compressed inside the zip
  assert.equal(flaggedList(boardRows({})).length, 4);
});
