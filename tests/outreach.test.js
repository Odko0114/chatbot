// The outreach robot (scripts/send-outreach.js) in "dry" mode: builds emails, sends nothing.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

test('outreach: test mode builds personal emails and changes nothing in the lead list', () => {
  // Own sample list (the real list may already be fully emailed).
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'outreach-test-'));
  const file = path.join(dir, 'leads.json');
  fs.writeFileSync(file, JSON.stringify({ companies: { '1000000-1': { businessId: '1000000-1', name: 'Uusi Oy', email: 'info@uusi.fi', website: 'https://uusi.fi', line: 'Siivous', ready: true, listedAt: '2026-11-11' } } }));
  fs.writeFileSync(path.join(dir, 'status.json'), '{}');
  const before = fs.readFileSync(file, 'utf8');
  const out = execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'send-outreach.js')], {
    env: { PATH: process.env.PATH, LEADS_FILE: file, LEADS_STATUS_FILE: path.join(dir, 'status.json'), OUTREACH_DRY: '1', GMAIL_USER: 'robot@example.com', GMAIL_APP_PASSWORD: 'x', SENDER_NAME: 'Testi', SENDER_PHONE: '040', PUBLIC_URL: 'https://example.com' },
    encoding: 'utf8',
  });
  assert.match(out, /Mode: test/);
  assert.match(out, /kuka hänelle vastaa/);
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'test mode must not mark anything as sent');
});

test('outreach: refuses to run without the Gmail secrets', () => {
  assert.throws(() =>
    execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'send-outreach.js')], { env: { PATH: process.env.PATH }, stdio: 'pipe' })
  );
});

test('outreach live: one reminder after 7 days (as a reply), never a second one, never to repliers', () => {
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'outreach-'));
  const daysAgo = (d) => new Date(Date.now() - d * 864e5).toISOString();
  const base = { ready: true, website: 'https://x.fi', line: 'Siivous', listedAt: '2026-11-11' };
  const companies = {
    '1000000-1': { ...base, businessId: '1000000-1', name: 'Uusi Oy', email: 'info@uusi.fi' },
    '2000000-2': { ...base, businessId: '2000000-2', name: 'Vanha Oy', email: 'info@vanha.fi', emailedAt: daysAgo(8), messageId: '<abc@x>' },
    '3000000-3': { ...base, businessId: '3000000-3', name: 'Tuore Oy', email: 'info@tuore.fi', emailedAt: daysAgo(3) },
    '4000000-4': { ...base, businessId: '4000000-4', name: 'Vastasi Oy', email: 'info@vastasi.fi', emailedAt: daysAgo(9), repliedAt: daysAgo(8) },
    '5000000-5': { ...base, businessId: '5000000-5', name: 'Muistutettu Oy', email: 'info@muist.fi', emailedAt: daysAgo(20), followUpAt: daysAgo(13) },
  };
  fs.writeFileSync(path.join(dir, 'leads.json'), JSON.stringify({ companies }));
  fs.writeFileSync(path.join(dir, 'status.json'), '{}');
  const run = () =>
    execFileSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'send-outreach.js')], {
      env: { PATH: process.env.PATH, OUTREACH_DRY: '1', OUTREACH_MODE: 'live', OUTREACH_IGNORE_WEEKEND: '1', LEADS_FILE: path.join(dir, 'leads.json'), LEADS_STATUS_FILE: path.join(dir, 'status.json'), GMAIL_USER: 'robot@example.com', GMAIL_APP_PASSWORD: 'x', SENDER_NAME: 'Testi', SENDER_PHONE: '040', PUBLIC_URL: 'https://example.com' },
      encoding: 'utf8',
    });
  const out = run();
  assert.match(out, /Sending 1 reminder\(s\) and 1 new email\(s\)/);
  assert.match(out, /reminder: Vanha Oy/);
  assert.match(out, /palaan vielä lyhyesti/);
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'leads.json'), 'utf8')).companies;
  assert.ok(after['2000000-2'].followUpAt, 'reminder recorded');
  assert.ok(after['1000000-1'].emailedAt, 'new company emailed');
  assert.ok(!after['3000000-3'].followUpAt && !after['4000000-4'].followUpAt);
  assert.match(run(), /Sending 0 reminder\(s\) and 0 new email\(s\)/, 'never twice');
});
