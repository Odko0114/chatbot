// How the outreach robot understands answers in the inbox (scripts/send-outreach.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { simpleParser } = require('mailparser');
const { buildIndex, processMessage } = require('../scripts/send-outreach');

const OWN = 'chat.avustaja@gmail.com';
const OURS = '<abc123@gmail.com>';
const lead = () => ({ businessId: '1', name: 'Putki Oy', email: 'info@putki.fi', website: 'https://putki.fi', emailedAt: '2026-11-24T05:30:00Z', messageId: OURS });
const mail = (headers, body) => Buffer.from(`${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n${body}\r\n`);
const run = async (raw, l = lead()) => {
  const db = { companies: { 1: l } };
  const counts = { replies: 0, noThanks: 0, bounced: 0, blocked: 0, complaints: 0, unmatched: 0 };
  const kind = processMessage(await simpleParser(raw), raw.toString(), buildIndex(db), OWN, counts);
  return { l, counts, kind };
};
const QUOTED = '\r\n\r\nma 24.11.2026 klo 7.30 Odko kirjoitti:\r\n> Jos ette halua viestejä meiltä, vastatkaa "ei kiitos"';

test('inbox: "ei kiitos" from ANOTHER address is found through the email conversation', async () => {
  const r = await run(mail({ From: 'Matti <matti.meikalainen@gmail.com>', To: OWN, Subject: 'Re: Kun puhelimeen ei ehdi vastata', 'In-Reply-To': OURS, 'Content-Type': 'text/plain; charset=utf-8' }, 'Ei kiitos.' + QUOTED));
  assert.equal(r.kind, 'reply');
  assert.ok(r.l.repliedAt);
  assert.equal(r.l.optOut, true);
});

test('inbox: base64 and quoted-printable bodies are read', async () => {
  const b64 = await run(mail({ From: 'info@putki.fi', To: OWN, Subject: 'Re: x', 'Content-Type': 'text/plain; charset=utf-8', 'Content-Transfer-Encoding': 'base64' }, Buffer.from('Ei kiitos, ei kiinnosta.').toString('base64')));
  assert.equal(b64.l.optOut, true);
  const qp = await run(mail({ From: 'info@putki.fi', To: OWN, Subject: 'Re: x', 'Content-Type': 'text/plain; charset=utf-8', 'Content-Transfer-Encoding': 'quoted-printable' }, 'Emme ole kiinnostuneita, kiitos. Ei tarvetta t=C3=A4ll=C3=A4 hetkell=C3=A4.'));
  assert.equal(qp.l.optOut, true);
});

test('inbox: a friendly answer is a reply, not a "no thanks" (our own quoted opt-out line is ignored)', async () => {
  const r = await run(mail({ From: 'info@putki.fi', To: OWN, Subject: 'Re: Kun puhelimeen ei ehdi vastata', 'In-Reply-To': OURS }, 'Kyllä kiitos, soittakaa huomenna.' + QUOTED));
  assert.equal(r.l.optOut, undefined);
  assert.ok(r.l.repliedAt);
  assert.equal(r.counts.replies, 1);
});

test('inbox: out-of-office, own messages and strangers are not replies; unknown answers are reported', async () => {
  const auto = await run(mail({ From: 'info@putki.fi', To: OWN, Subject: 'Automaattinen vastaus: poissa toimistolta', 'Auto-Submitted': 'auto-replied' }, 'Ei kiitos'));
  assert.equal(auto.kind, 'auto');
  assert.equal(auto.l.repliedAt, undefined);
  assert.equal((await run(mail({ From: OWN, To: OWN, Subject: '[TESTI] x' }, 'hei'))).kind, 'own');
  const stranger = await run(mail({ From: 'joku@muu.fi', To: OWN, Subject: 'Re: Kun puhelimeen ei ehdi vastata' }, 'Ei kiitos'));
  assert.equal(stranger.kind, 'unmatched');
  assert.equal(stranger.counts.unmatched, 1, 'reported, so nothing is lost');
  assert.equal(stranger.l.optOut, undefined);
});

test('inbox: bounces mark the address', async () => {
  const r = await run(mail({ From: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', To: OWN, Subject: 'Delivery Status Notification (Failure)' }, 'Your message wasn\'t delivered to info@putki.fi because the address couldn\'t be found.'));
  assert.equal(r.kind, 'bounce');
  assert.ok(r.l.bouncedAt);
});

const DSN_ADDRESS = 'Your message wasn\'t delivered to info@putki.fi because the address couldn\'t be found, or is unable to receive mail.\r\n\r\nThe response from the remote server was:\r\n550 5.1.1 The email account that you tried to reach does not exist.';
const DSN_BLOCKED = 'Your message wasn\'t delivered to info@putki.fi.\r\n\r\nThe response from the remote server was:\r\n550 5.7.1 Message rejected as spam by Postini: this message is likely unsolicited mail.';

test('inbox: failed deliveries say WHY: missing address vs. blocked as spam', async () => {
  const a = await run(mail({ From: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', To: OWN, Subject: 'Delivery Status Notification (Failure)' }, DSN_ADDRESS));
  assert.equal(a.l.bounceKind, 'address');
  assert.match(a.l.bounceReason, /5\.1\.1/);
  const b = await run(mail({ From: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', To: OWN, Subject: 'Delivery Status Notification (Failure)' }, DSN_BLOCKED));
  assert.equal(b.l.bounceKind, 'blocked');
  assert.equal(b.counts.blocked, 1);
  assert.match(b.l.bounceReason, /unsolicited/);
});

test('inbox: a "delivery delayed" warning is NOT a failure', async () => {
  const r = await run(mail({ From: 'Mail Delivery Subsystem <mailer-daemon@googlemail.com>', To: OWN, Subject: 'Delivery Status Notification (Delay)' }, 'Delivery to info@putki.fi has been delayed. Google will keep trying.'));
  assert.equal(r.kind, 'delay');
  assert.equal(r.l.bouncedAt, undefined);
});

test('inbox: a failure notice from any sender is recognised, and found by our Message-ID', async () => {
  // Sent by the company's own mail system, naming a DIFFERENT (forwarding) address.
  const r = await run(mail({ From: 'System Administrator <noreply@mail.putki.fi>', To: OWN, Subject: 'Undeliverable: Kun puhelimeen ei ehdi vastata' }, `Delivery has failed to: forward@elsewhere.fi\r\n550 5.1.1 user unknown\r\n\r\nOriginal message:\r\nMessage-ID: ${OURS}\r\n`));
  assert.equal(r.kind, 'bounce');
  assert.ok(r.l.bouncedAt);
  assert.equal(r.l.bounceKind, 'address');
});

test('inbox: complaints are flagged separately; the answer is saved for the board', async () => {
  const r = await run(mail({ From: 'info@putki.fi', To: OWN, Subject: 'Re: Kun puhelimeen ei ehdi vastata', 'In-Reply-To': OURS }, 'Tämä on roskapostia. Mistä saitte osoitteeni? Älkää lähettäkö enää.'));
  assert.equal(r.l.optOut, true);
  assert.equal(r.l.complaint, true);
  assert.equal(r.counts.complaints, 1);
  assert.ok(r.l.optOutAt);
  assert.match(r.l.optOutText, /roskapostia/);
  const polite = await run(mail({ From: 'info@putki.fi', To: OWN, Subject: 'Re: x', 'In-Reply-To': OURS }, 'Ei kiitos, ei tarvetta.'));
  assert.equal(polite.l.optOut, true);
  assert.equal(polite.l.complaint, undefined);
});

test('inbox: Microsoft "Recipient address rejected: Access denied" and DNS errors are a missing address, not a block', async () => {
  const { bounceKind, usableEmail } = require('../scripts/send-outreach');
  assert.equal(bounceKind('550 5.4.1 Recipient address rejected: Access denied. AS(201806281)'), 'address');
  assert.equal(bounceKind("DNS Error: DNS type 'mx' lookup of x.fi responded with code SERVFAIL"), 'address');
  assert.equal(bounceKind('550 5.7.1 Message rejected as spam'), 'blocked');
  assert.equal(usableEmail('etunimi.sukunimi@firma.fi'), false);
  assert.equal(usableEmail('info@firma.fi'), true);
  assert.equal(usableEmail('matti@etunimi-oy.fi'), true);
});
