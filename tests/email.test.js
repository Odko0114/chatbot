// How emails are sent: Resend > project Gmail > printed in the log.
const { test } = require('node:test');
const assert = require('node:assert/strict');

test('email: picks Gmail when only the Gmail secrets are set, shows the business name', () => {
  delete process.env.RESEND_API_KEY;
  process.env.GMAIL_USER = 'robot@gmail.com';
  process.env.GMAIL_APP_PASSWORD = 'abcd efgh ijkl mnop';
  const { emailMode, displayName } = require('../server/email');
  assert.equal(emailMode(), 'gmail');
  assert.equal(displayName('Kaakelikuu Oy <onboarding@resend.dev>'), 'Kaakelikuu Oy');
  assert.equal(displayName(undefined), 'Chat-avustaja');
  process.env.RESEND_API_KEY = 're_test';
  assert.equal(emailMode(), 'resend', 'Resend wins once it is set up');
});

test('email: the Apps Script relay is used when set, and its answer is checked', async () => {
  const http = require('http');
  let got = null;
  const server = http.createServer((req, res) => {
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      got = JSON.parse(b);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(got.secret === 'relay-secret' ? { ok: true } : { ok: false, error: 'bad secret' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  delete process.env.RESEND_API_KEY;
  process.env.EMAIL_RELAY_URL = `http://127.0.0.1:${server.address().port}/exec`;
  process.env.EMAIL_RELAY_SECRET = 'relay-secret';
  const { sendEmail, emailMode } = require('../server/email');
  assert.equal(emailMode(), 'relay');
  const r = await sendEmail({ to: ['a@x.fi', 'b@x.fi'], subject: 'Uusi tarjouspyyntö', text: 'Hei', from: 'Kaakelikuu Oy <x@y>', replyTo: 'c@x.fi' });
  assert.deepEqual(r, { ok: true, mode: 'relay' });
  assert.equal(got.to, 'a@x.fi,b@x.fi');
  assert.equal(got.name, 'Kaakelikuu Oy');
  assert.equal(got.replyTo, 'c@x.fi');
  process.env.EMAIL_RELAY_SECRET = 'wrong';
  assert.equal((await sendEmail({ to: 'a@x.fi', subject: 's', text: 't' })).ok, false);
  await new Promise((r) => server.close(r));
});
