// Automatic tests for the whole server. Run with:  npm test
// Uses a pretend AI and a temporary data folder, so it is free and safe.

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startFakeAI, startServer, waitFor } = require('./helpers');

let ai;
let srv;
const CLIENT = 'lakeuden-puhdas';
const SITE = 'https://lakeudenpuhdas.example';

before(async () => {
  ai = await startFakeAI();
  srv = await startServer(ai.url);
});
after(async () => {
  await srv.stop();
  await ai.stop();
});

const get = (p, headers = {}) => fetch(srv.url + p, { headers, redirect: 'manual' });
const postJson = (p, body, origin = SITE) => fetch(srv.url + p, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) });
const postForm = (p, fields) => fetch(srv.url + p, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(fields).toString(), redirect: 'manual' });
const chat = (text, conversationId = 'conv-test-0001', origin) => postJson(`/api/chat/${CLIENT}`, { conversationId, messages: [{ role: 'user', content: text }] }, origin);
const quotesFile = () => path.join(srv.dataDir, CLIENT, 'quotes.json');
const readQuotesFile = () => (fs.existsSync(quotesFile()) ? JSON.parse(fs.readFileSync(quotesFile(), 'utf8')) : []);
const jpeg = (n = 500) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n)]);
const sendPhoto = (conversationId, body = jpeg(), origin = SITE) =>
  fetch(`${srv.url}/api/photo/${CLIENT}`, { method: 'POST', headers: { 'content-type': 'image/jpeg', origin, 'x-conversation-id': conversationId }, body });

test('server is alive', async () => {
  const r = await get('/health');
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true });
});

test('chat settings: public, but unknown websites and clients are refused', async () => {
  const ok = await get(`/api/config/${CLIENT}`);
  assert.equal(ok.status, 200);
  const cfg = await ok.json();
  assert.equal(cfg.businessName, 'Lakeuden Puhdas Oy');
  assert.equal(cfg.ownerEmail, undefined, 'owner email must not be public');
  assert.equal((await get(`/api/config/${CLIENT}`, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await get('/api/config/no-such-client')).status, 404);
});

test('chat: answers from an allowed website, blocks others, checks the input', async () => {
  const r = await chat('Paljonko kotisiivous maksaa?');
  assert.equal(r.status, 200);
  assert.equal((await r.json()).reply, 'Kotisiivous maksaa 45 €/h.');
  assert.equal(r.headers.get('access-control-allow-origin'), SITE);

  assert.equal((await chat('Hei', 'conv-test-0001', 'https://evil.example')).status, 403);
  assert.equal((await postJson(`/api/chat/${CLIENT}`, { conversationId: 'x', messages: [] })).status, 400);
  assert.equal((await chat('a'.repeat(1001))).status, 400, 'too long message');

  // The AI request: the big system prompt is cached (cheaper), with adaptive thinking.
  const req = ai.requests.filter((x) => x.url.startsWith('/v1/messages') && Array.isArray(x.body.system)).pop();
  assert.ok(req.body.system[0].cache_control, 'system prompt should be cached');
  assert.equal(req.body.thinking.type, 'adaptive');
  assert.ok(req.body.system[0].text.includes('Lakeuden Puhdas'));
});

test('if the AI gives no answer, the customer gets the phone number in their language', async () => {
  const fi = await (await chat('Hei, onko teillä EMPTY')).json();
  assert.match(fi.reply, /040 123 4567/);
  assert.match(fi.reply, /Pahoittelut/);
  const sv = await (await chat('Hej, vad kostar städning? EMPTY')).json();
  assert.match(sv.reply, /Tyvärr/);
  const en = await (await chat('Hello, what is the price? EMPTY')).json();
  assert.match(en.reply, /Sorry/);
});

let quote;
test('quote request: saved, emailed to the owner, statistics kept', async () => {
  const r = await chat('Haluan TARJOUS muuttosiivouksesta', 'conv-quote-0001');
  const body = await r.json();
  assert.equal(body.quoteSubmitted, true);
  assert.match(body.reply, /Välitin/);
  quote = readQuotesFile().find((q) => q.conversationId === 'conv-quote-0001');
  assert.ok(quote, 'quote saved in quotes.json');
  assert.equal(quote.quote.name, 'Testi Asiakas');
  assert.equal(quote.handledAt, null);
  assert.ok(await waitFor(() => srv.output().includes('Uusi tarjouspyyntö')), 'owner email printed');
  const { monthStats } = require('../server/report');
  const { loadClient } = require('../server/clients');
  const { monthKey } = require('../server/storage');
  const stats = monthStats(loadClient(CLIENT), monthKey());
  assert.equal(stats.quotes.length, 1);
  assert.ok(stats.conversations >= 2);
});

test('photos: only real JPEGs, max 10 per conversation, attached to the quote', async () => {
  assert.equal((await sendPhoto('conv-quote-0001', Buffer.from('not a picture at all'.repeat(10)))).status, 400);
  assert.equal((await sendPhoto('conv-quote-0001', jpeg(), 'https://evil.example')).status, 403);
  for (let i = 0; i < 10; i++) assert.equal((await sendPhoto('conv-quote-0001')).status, 200, `photo ${i + 1}`);
  assert.equal((await sendPhoto('conv-quote-0001')).status, 400, '11th photo refused');
  const q = readQuotesFile().find((x) => x.id === quote.id);
  assert.equal(q.photos.length, 10);
  const photo = await get(`/kuva/${CLIENT}/${q.id}/${q.photos[0]}?t=${q.handleToken}`);
  assert.equal(photo.status, 200);
  assert.equal((await get(`/kuva/${CLIENT}/${q.id}/${q.photos[0]}?t=wrong`)).status, 404);
});

test('owner page: works only with the secret key', async () => {
  const { ownerKey } = require('../server/owner');
  const { loadClient } = require('../server/clients');
  const key = ownerKey(loadClient(CLIENT));
  assert.equal((await get(`/omistaja/${CLIENT}?k=wrong`)).status, 404);
  const r = await get(`/omistaja/${CLIENT}?k=${key}`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Testi Asiakas/);
});

test('"mark handled" button: asks first, then marks, wrong token fails', async () => {
  const link = `/hoidettu/${CLIENT}/${quote.id}?t=${quote.handleToken}`;
  assert.equal((await get(`/hoidettu/${CLIENT}/${quote.id}?t=wrong`)).status, 404);
  assert.match(await (await get(link)).text(), /Merkitäänkö hoidetuksi/);
  assert.equal(readQuotesFile()[0].handledAt, null, 'opening the link alone does not mark it');
  const r = await fetch(srv.url + link, { method: 'POST' });
  assert.equal(r.status, 200);
  assert.ok(readQuotesFile().find((q) => q.id === quote.id).handledAt);
});

test('admin page: works only with the secret key', async () => {
  const { adminKey } = require('../server/admin');
  assert.equal((await get('/admin?k=wrong')).status, 404);
  const r = await get(`/admin?k=${adminKey()}`);
  assert.equal(r.status, 200);
  assert.match(await r.text(), /Lakeuden Puhdas/);
});

test('new client: form link → form → AI info sheet → test bot → live → remove', async () => {
  const { adminKey } = require('../server/admin');
  const k = adminKey();
  const { createInviteToken } = require('../server/onboarding');
  const token = createInviteToken();
  assert.equal((await get('/aloitus/1.abcdefgh.wrongwrongwrongwrongwron')).status, 404);
  assert.equal((await get(`/aloitus/${token}`)).status, 200);

  // Missing answers: the form comes back with a problem list, nothing saved.
  const bad = await (await postForm(`/aloitus/${token}`, { businessName: 'Testimaalaus Oy' })).text();
  assert.match(bad, /puuttuu/);

  const form = {
    businessName: 'Testimaalaus Oy',
    ownerName: 'Testi Omistaja',
    ownerEmail: 'omistaja@testimaalaus.example',
    phone: '040 999 8888',
    website: 'testimaalaus.example',
    services: 'Sisämaalaus 40 €/h',
    area: 'Seinäjoki',
  };
  assert.equal((await postForm(`/aloitus/${token}`, form)).status, 200);
  const draftsDir = path.join(srv.dataDir, 'drafts');
  const draft = await waitFor(() => {
    if (!fs.existsSync(draftsDir)) return null;
    const d = fs.readdirSync(draftsDir).map((f) => JSON.parse(fs.readFileSync(path.join(draftsDir, f), 'utf8')))[0];
    return d && d.status === 'ready' ? d : null;
  });
  assert.ok(draft, 'draft is ready');
  assert.equal(draft.aiWritten, true);
  assert.match(draft.info, /40 €\/h/);
  assert.equal((await get(`/admin/draft/${draft.id}?k=${k}`)).status, 200);

  // Create the test bot.
  const id = 'testimaalaus';
  const r = await postForm(`/admin/draft/${draft.id}/create?k=${k}`, {
    clientId: id,
    businessName: form.businessName,
    ownerName: form.ownerName,
    ownerEmail: form.ownerEmail,
    allowedDomains: 'testimaalaus.example www.testimaalaus.example',
    phone: form.phone,
    brandColor: '#0f6475',
    defaultLanguage: 'fi',
    greetingFi: 'Hei! Miten voin auttaa?',
    privacyPolicyUrl: 'https://testimaalaus.example',
    info: draft.info,
  });
  assert.equal(r.status, 303, 'redirects to the client page');
  const created = JSON.parse(fs.readFileSync(path.join(srv.dataDir, 'clients', id, 'config.json'), 'utf8'));
  assert.equal(created.draft, true, 'starts in test mode');
  assert.equal((await get(`/api/config/${id}`)).status, 200);

  // Approve: make it live.
  assert.equal((await postForm(`/admin/client/${id}/live?k=${k}`, { live: '1' })).status, 303);
  assert.equal(JSON.parse(fs.readFileSync(path.join(srv.dataDir, 'clients', id, 'config.json'), 'utf8')).draft, undefined);

  // CSV export works.
  const csv = await get(`/admin/client/${id}/export.csv?k=${k}`);
  assert.equal(csv.status, 200);
  assert.match(csv.headers.get('content-type'), /text\/csv/);

  // Remove: a wrong confirmation does nothing; the right one deletes everything.
  assert.match(await (await postForm(`/admin/client/${id}/remove?k=${k}`, { confirm: 'oops' })).text(), /Not removed/);
  assert.equal((await get(`/api/config/${id}`)).status, 200);
  assert.equal((await postForm(`/admin/client/${id}/remove?k=${k}`, { confirm: id })).status, 200);
  assert.equal((await get(`/api/config/${id}`)).status, 404);
  assert.equal(fs.existsSync(path.join(srv.dataDir, 'clients', id)), false);
});

test('lead board: sales key works but never opens admin; statuses save; Excel downloads', async () => {
  const { adminKey } = require('../server/admin');
  const { salesKey } = require('../server/leads');
  const k = salesKey();
  assert.equal((await get('/leads?k=wrong')).status, 404);
  assert.equal((await get(`/admin?k=${k}`)).status, 404, 'sales key must not open admin');
  assert.equal((await get(`/leads?k=${adminKey()}`)).status, 200);
  const board = await (await get(`/leads?k=${k}`)).text();
  assert.match(board, /Lead board/);
  assert.ok(!board.includes(adminKey()), 'board must not contain the admin key');
  const id = (board.match(/id="c-(\d{7}-\d)"/) || [])[1];
  assert.ok(id, 'board lists companies');

  // Set "Call booked" + salesperson + note.
  const r = await postForm(`/leads/status/${id}?k=${k}`, { status: 'call', seller: 'Testi Myyjä', note: 'Soita ti 10' });
  assert.equal(r.status, 303);
  const saved = JSON.parse(fs.readFileSync(path.join(srv.dataDir, 'lead-status.json'), 'utf8'))[id];
  assert.equal(saved.status, 'call');
  assert.equal(saved.seller, 'Testi Myyjä');
  assert.ok(saved.sellerSince);
  const adminHtml = await (await get(`/admin?k=${adminKey()}`)).text();
  assert.match(adminHtml, /Sales \(all time\)/);
  assert.match(adminHtml, /Start the email robot now/);
  assert.match(adminHtml, /live: emails companies Mon–Fri at 07:30/, 'reads the mode from outreach.yml');
  const started = await postForm(`/admin/outreach/start?k=${adminKey()}`, {});
  assert.match(decodeURIComponent(started.headers.get('location')), /did not start: GITHUB_TOKEN is not set/);
  assert.equal((await postForm('/admin/outreach/start?k=wrong', {})).status, 404);
  assert.match(adminHtml, /<td><b>Testi Myyjä<\/b><\/td><td>1<\/td><td>1<\/td>/, 'salesperson table counts the call');
  const callView = await (await get(`/leads?k=${k}&f=call`)).text();
  assert.match(callView, /Soita ti 10/);
  assert.equal((await postForm(`/leads/status/${id}?k=${k}`, { status: 'hacked' })).headers.get('location').includes('err='), true);
  assert.equal((await postForm(`/leads/status/0000000-0?k=${k}`, { status: 'call' })).status, 404);

  // Email page for that company (no admin key on it).
  const page = await get(`/leads/viesti/${id}?k=${k}`);
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Kun puhelimeen ei ehdi vastata/);
  assert.match(html, /49 €\/kk/);
  assert.ok(!html.includes(adminKey()));
  assert.equal((await get(`/leads/viesti/0000000-0?k=${k}`)).status, 404);

  // Excel download: a real .xlsx (zip) file.
  const x = await get(`/leads.xlsx?k=${k}`);
  assert.equal(x.status, 200);
  assert.match(x.headers.get('content-disposition'), /leads-\d{4}-\d{2}-\d{2}\.xlsx/);
  const buf = Buffer.from(await x.arrayBuffer());
  assert.equal(buf.slice(0, 2).toString(), 'PK');
});

test('sales guide page is public and has no secrets', async () => {
  const { adminKey } = require('../server/admin');
  const { salesKey } = require('../server/leads');
  const r = await get('/myynti');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.match(html, /1 month free/);
  assert.ok(!html.includes(adminKey()) && !html.includes(salesKey()));
  assert.equal((await fetch(srv.url + '/esittely.mp4', { method: 'HEAD' })).status, 200);
});

test('outreach email: first name only when safe, price and opt-out included', () => {
  const { firstName, emailBody } = require('../server/leads');
  assert.equal(firstName('harri@esimerkkiputki.fi', 'https://esimerkkiputki.fi/'), 'Harri');
  assert.equal(firstName('kyosti.virtanen@testilvi.fi', 'https://www.testilvi.fi/'), 'Kyösti');
  assert.equal(firstName('info@x.fi', 'https://x.fi'), '');
  assert.equal(firstName('malliputki@gmail.com', 'https://malliputki.fi'), '', 'not on the company domain');
  assert.equal(firstName('putki@putkimatti.fi', 'https://putkimatti.fi'), '', 'part of the company name');
  const t = emailBody({ line: 'Siivous', email: 'info@x.fi', website: 'https://x.fi' });
  assert.match(t, /^Hei,/);
  assert.match(t, /muuttosiivous/);
  assert.match(t, /49 €\/kk/);
  assert.match(t, /ei kiitos/);
  assert.equal((t.match(/https?:\/\//g) || []).length, 1, 'only one link (better delivery)');
});

test('demo page from the email shows the "fictional company" banner', async () => {
  assert.match(await (await get('/demo/kaakelikuu?kokeile=1')).text(), /kuvitteellinen esimerkkiyritys/);
  assert.doesNotMatch(await (await get('/demo/kaakelikuu')).text(), /role="note"/);
});

test('demo page and widget file load', async () => {
  const demo = await get(`/demo/${CLIENT}`);
  assert.equal(demo.status, 200);
  assert.match(await demo.text(), /widget\.js/);
  const w = await get('/widget.js');
  assert.equal(w.status, 200);
  assert.equal((await get('/client-assets/lakeuden-puhdas/..%2Fconfig.json')).status, 404, 'no access to other files');
});
