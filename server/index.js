// QuoteBot server — the main entry point.
// Start it with:  npm start

// The automatic tests (npm test) set QUOTEBOT_TEST=1 so a .env file on the computer can't change their settings.
if (process.env.QUOTEBOT_TEST !== '1') require('dotenv').config({ quiet: true, override: true });
const path = require('path');
const express = require('express');
const { loadClient, listClientIds, publicConfig } = require('./clients');
const { chat, checkKey } = require('./ai');
const { logChat, logStat } = require('./storage');
const { renderDemoPage, renderBookmarkletPage } = require('./demo');
const { checkRate, conversationFull, useMonthlyMessage } = require('./limits');
const { startCleanupSchedule } = require('./cleanup');
const { startReportSchedule } = require('./report');
const { alert } = require('./alerts');
const { startReminderSchedule } = require('./followup');
const { findQuote, markHandled, markHandledById, readQuotes, attachLatePhoto } = require('./quotes');
const { savePhoto, photoFile } = require('./photos');
const { ownerKeyMatches, ownerLink, renderOwnerPage } = require('./owner');
const { adminKeyMatches, adminLink, renderAdminPage, configFromEditor, renderInvitePage, renderDraftPage, renderClientEditPage } = require('./admin');
const onboarding = require('./onboarding');
const { writeInfoSheet } = require('./ai');
const { quotesCsv, removeClient } = require('./offboarding');
const { loadClientRaw, saveClient, isValidClientId } = require('./clients');
const { sendReport } = require('./report');
const { monthStats } = require('./report');
const { monthKey } = require('./storage');

const MAX_MESSAGE_LENGTH = 1000; // characters per customer message
const MAX_USER_MESSAGES = 30; // customer messages per conversation
const MAX_HISTORY = MAX_USER_MESSAGES * 2; // customer + bot messages

const PORT = process.env.PORT || 3000;
const keyStatus = { result: null, at: null }; // last AI key check, shown on the admin page
const startedAt = new Date();
const app = express();
app.disable('x-powered-by');
// On Render the server sits behind one proxy. This makes req.ip the visitor's
// real address (needed for the per-visitor rate limit).
app.set('trust proxy', 1);

// Read JSON sent by the chat widget (max 20 KB per request).
app.use(express.json({ limit: '20kb' }));
// Read normal web forms (questionnaire, admin pages).
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

// Files in /public (widget.js) are served as they are. Browsers may keep a copy
// for 5 minutes, so updates to widget.js reach websites quickly.
app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '5m' }));

// Health check: Render (our host) uses this to see that the server is alive.
app.get('/health', (req, res) => {
  res.json({ ok: true });
});

// ---------------------------------------------------------------------------
// Domain check ("CORS").
// A browser tells us which website a request comes from (the "Origin" header).
// We only answer websites listed in the client's config.json "allowedDomains",
// plus localhost (for testing) and our own server (for the demo pages).
// ---------------------------------------------------------------------------
function ownHostname() {
  try {
    // Render sets RENDER_EXTERNAL_URL automatically (e.g. https://quotebot-abcd.onrender.com).
    return new URL(process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL).hostname;
  } catch {
    return null;
  }
}

function isAllowedOrigin(client, origin) {
  if (!origin) return false;
  let hostname;
  try {
    hostname = new URL(origin).hostname.toLowerCase();
  } catch {
    return false; // e.g. "null" from a file opened directly on the computer
  }
  if (hostname === 'localhost' || hostname === '127.0.0.1') return true;
  if (hostname === ownHostname()) return true;
  return client.config.allowedDomains.some((d) => String(d).toLowerCase().trim() === hostname);
}

// Runs before every /api/... request that names a client.
// Note: browsers leave out the Origin header on simple GET requests to the same
// site (our demo page). The config is public info anyway (name, colour, greeting),
// so a GET without Origin is allowed. The chat (POST, costs money) always needs it.
function checkClientAndOrigin(req, res, next) {
  const client = loadClient(req.params.clientId);
  if (!client) return res.status(404).json({ error: 'Unknown client' });
  const origin = req.get('Origin');
  if (!origin && req.method === 'GET') {
    req.client = client;
    return next();
  }
  if (!isAllowedOrigin(client, origin)) {
    console.warn(`[blocked] ${client.id}: request from a website not in allowedDomains: ${origin || '(no origin)'}`);
    return res.status(403).json({ error: 'This website is not allowed to use this chat' });
  }
  res.set('Access-Control-Allow-Origin', origin);
  res.set('Vary', 'Origin');
  req.client = client;
  next();
}

// Browsers send a "may I?" request (OPTIONS) before the real one.
app.options('/api/:kind/:clientId', checkClientAndOrigin, (req, res) => {
  res.set('Access-Control-Allow-Methods', 'GET, POST');
  res.set('Access-Control-Allow-Headers', 'Content-Type, X-Conversation-Id');
  res.set('Access-Control-Max-Age', '600');
  res.sendStatus(204);
});

// The widget asks for the business's public settings (name, colour, greeting...).
app.get('/api/config/:clientId', checkClientAndOrigin, (req, res) => {
  res.json(publicConfig(req.client));
});

// A rough guess of the customer's language, used only for error messages.
function guessLanguage(text, fallback) {
  // Swedish first: it shares ä/ö with Finnish, but has its own common words and å.
  if (/å/i.test(text) || /\b(hej|tack|vad|kostar|jag|och|är|behöver|hur|mycket|kan ni|städning|offert|badrum)\b/i.test(text)) return 'sv';
  if (/[äö]/i.test(text) || /\b(hei|moi|kiitos|paljonko|mitä|onko|voiko|kuinka|tarvitsen)\b/i.test(text)) return 'fi';
  if (/\b(the|hello|hi|how|what|price|do you|can you|need|want|book|is|are|my|i)\b/i.test(text)) return 'en';
  return fallback;
}

// The "please contact us directly" message, used whenever the AI can't answer.
function contactMessage(client, lang) {
  const { phone, email } = client.config.contact;
  const contact = [phone, email].filter(Boolean).join(' / ');
  if (lang === 'en') return `Sorry, something went wrong. Please call or email us directly: ${contact}.`;
  if (lang === 'sv') return `Tyvärr gick något fel. Ring eller mejla oss direkt: ${contact}.`;
  return `Pahoittelut, jokin meni pieleen. Soita tai lähetä sähköpostia suoraan: ${contact}.`;
}

// Shown when a limit is reached. Never mentions limits to the customer.
function directContactMessage(client, lang) {
  const { phone, email } = client.config.contact;
  const contact = [phone, email].filter(Boolean).join(' / ');
  if (lang === 'en') return `Our chat assistant is not available right now. Please call or email us directly: ${contact}.`;
  if (lang === 'sv') return `Chattassistenten är inte tillgänglig just nu. Ring eller mejla oss direkt: ${contact}.`;
  return `Chat-avustaja ei ole juuri nyt käytettävissä. Soita tai lähetä sähköpostia suoraan: ${contact}.`;
}

function slowDownMessage(lang) {
  if (lang === 'en') return 'You are sending messages very quickly. Please wait a moment and try again.';
  if (lang === 'sv') return 'Du skickar meddelanden väldigt snabbt. Vänta en stund och försök igen.';
  return 'Lähetät viestejä todella nopeasti. Odota hetki ja yritä uudelleen.';
}

// Checks that the conversation sent by the widget looks right.
// Returns an error text, or null if everything is fine.
function validateHistory(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return 'messages must be a non-empty list';
  if (messages.length > MAX_HISTORY) return 'conversation is too long';
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    const expectedRole = i % 2 === 0 ? 'user' : 'assistant';
    if (!m || m.role !== expectedRole) return 'messages must alternate user / assistant, starting with user';
    if (typeof m.content !== 'string' || !m.content.trim()) return 'every message needs text';
    const limit = m.role === 'user' ? MAX_MESSAGE_LENGTH : 4000;
    if (m.content.length > limit) return `message is too long (max ${MAX_MESSAGE_LENGTH} characters)`;
  }
  return null;
}

// The chat endpoint: the widget sends the conversation, we return the bot's reply.
app.post('/api/chat/:clientId', checkClientAndOrigin, async (req, res) => {
  const client = req.client;
  const { conversationId, messages } = req.body || {};

  if (typeof conversationId !== 'string' || !/^[A-Za-z0-9-]{8,64}$/.test(conversationId)) {
    return res.status(400).json({ error: 'Missing or invalid conversationId' });
  }
  const problem = validateHistory(messages);
  if (problem) return res.status(400).json({ error: problem });

  const lastUserText = messages[messages.length - 1].content;
  const lang = guessLanguage(lastUserText, client.config.defaultLanguage);

  // 1) Too many messages too fast from this visitor or for this client?
  const rate = checkRate(client.id, req.ip);
  if (rate) {
    console.warn(`[limit] ${client.id}: rate limit (${rate}) for a visitor`);
    return res.status(429).json({ error: 'Too many messages', reply: slowDownMessage(lang) });
  }
  // 2) Conversation too long?
  if (conversationFull(conversationId)) {
    return res.status(429).json({ error: 'Conversation limit reached', reply: directContactMessage(client, lang) });
  }
  // 3) Monthly limit for this client reached? Then don't call the AI at all.
  const monthly = useMonthlyMessage(client);
  if (!monthly.allowed) {
    return res.json({ reply: directContactMessage(client, lang), limitReached: true });
  }

  try {
    const started = Date.now();
    const result = await chat(client, messages, { conversationId });
    const reply = result.reply || contactMessage(client, lang);
    logChat(client.id, { conversationId, user: lastUserText, bot: reply, quoteSubmitted: result.quoteSubmitted });
    logStat(client.id, { conversationId, ms: Date.now() - started, quote: !!result.quoteSubmitted });
    res.json({ reply, quoteSubmitted: result.quoteSubmitted });
  } catch (err) {
    console.error(`[chat] ${client.id}: AI call failed:`, err.status || '', err.message);
    if (err.status === 401 || err.status === 403) {
      alert('ai-key', null, 'The AI key is not working: ALL chats are off', `Anthropic rejected the key (${err.status}). Customers see "contact us directly".\nMake a new key in the Anthropic console and update ANTHROPIC_API_KEY on Render.`);
    } else if (err.status === 400 && /credit|balance|billing/i.test(err.message)) {
      alert('ai-key', null, 'Anthropic credit has run out: ALL chats are off', 'Top up your Anthropic credit (and turn on auto top-up) in the Anthropic console.');
    } else {
      alert('ai-error', client.id, `AI errors for ${client.config.businessName}`, `The AI call failed: ${err.status || ''} ${err.message}\nCustomers saw "contact us directly". If this keeps happening, check status.anthropic.com and Render's logs.`);
    }
    res.status(502).json({ error: 'AI unavailable', reply: contactMessage(client, lang) });
  }
});

// Pictures for a client's demo page (logo, hero photo), kept in clients/<id>/.
// Only simple image file names are allowed, so no other files can be read.
app.get('/client-assets/:clientId/:file', (req, res) => {
  const client = loadClient(req.params.clientId);
  const file = req.params.file;
  if (!client || !/^[a-z0-9_-]{1,60}\.(jpe?g|png|webp)$/i.test(file)) return res.sendStatus(404);
  res.sendFile(path.join(client.dir, file), { maxAge: '1h' }, (err) => {
    if (err && !res.headersSent) res.sendStatus(404);
  });
});

// "Magic button" page: a bookmark that shows this client's chat on ANY website
// you open (for sales videos on the prospect's real site). It only changes what
// YOUR browser shows; the website itself is not changed.
app.get('/bookmarklet/:clientId', (req, res) => {
  const client = loadClient(req.params.clientId);
  if (!client) return res.status(404).send('Unknown client');
  res.type('html').send(renderBookmarkletPage(client, `${req.protocol}://${req.get('host')}`));
});

// "Mark as handled" page, opened from the button in the owner's email.
// GET only shows a confirm button (email programs sometimes open links by themselves);
// the request is marked handled only when the owner presses the button (POST).
function handledPage(client, title, body, button) {
  const c = client ? client.config.brandColor : '#0f6475';
  return `<!doctype html><html lang="fi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>${title}</title></head>
<body style="margin:0;font-family:system-ui,-apple-system,Arial,sans-serif;background:#f4f5f7;color:#1f2328">
<div style="max-width:440px;margin:60px auto;background:#fff;border-radius:14px;border:1px solid #e3e6ea;padding:28px;text-align:center">
<h1 style="font-size:22px;margin:0 0 10px">${title}</h1><p style="color:#52606d;line-height:1.5">${body}</p>
${button ? `<form method="post"><button style="margin-top:12px;background:${c};color:#fff;border:0;border-radius:10px;padding:14px 26px;font-size:17px;font-weight:bold;cursor:pointer">${button}</button></form>` : ''}
</div></body></html>`;
}
function escHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
}
const QUOTE_ID = /^[0-9a-f-]{36}$/;

app.get('/hoidettu/:clientId/:quoteId', (req, res) => {
  const client = loadClient(req.params.clientId);
  const record = client && QUOTE_ID.test(req.params.quoteId) && findQuote(client.id, req.params.quoteId, String(req.query.t || ''));
  res.set('Referrer-Policy', 'no-referrer');
  if (!record) return res.status(404).type('html').send(handledPage(null, 'Linkki ei toimi', 'Tarjouspyyntöä ei löytynyt. Se on ehkä poistettu.'));
  const who = `${escHtml(record.quote.name)} – ${escHtml(record.quote.job_type)}`;
  if (record.handledAt) return res.type('html').send(handledPage(client, '✓ Jo merkitty hoidetuksi', `${who}<br>Tästä pyynnöstä ei tule muistutusta.`));
  res.type('html').send(handledPage(client, 'Merkitäänkö hoidetuksi?', `${who}<br>Kun olet ottanut yhteyttä asiakkaaseen, paina alla olevaa nappia. Muistutusta ei sen jälkeen tule.`, '✓ Merkitse hoidetuksi'));
});

app.post('/hoidettu/:clientId/:quoteId', async (req, res) => {
  const client = loadClient(req.params.clientId);
  const record = client && QUOTE_ID.test(req.params.quoteId) && (await markHandled(client.id, req.params.quoteId, String(req.query.t || '')));
  res.set('Referrer-Policy', 'no-referrer');
  if (!record) return res.status(404).type('html').send(handledPage(null, 'Linkki ei toimi', 'Tarjouspyyntöä ei löytynyt.'));
  res.type('html').send(handledPage(client, '✓ Merkitty hoidetuksi', `${escHtml(record.quote.name)} – ${escHtml(record.quote.job_type)}<br>Kiitos! Tästä pyynnöstä ei tule muistutusta.`));
});

// Owner page: all quote requests for one business, behind a secret link.
function ownerAccess(req, res) {
  const client = loadClient(req.params.clientId);
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (!client || !ownerKeyMatches(client, String(req.query.k || ''))) {
    res.status(404).type('html').send(handledPage(null, 'Linkki ei toimi', 'Tarkista linkki tai pyydä uusi linkki palveluntarjoajalta.'));
    return null;
  }
  return client;
}

app.get('/omistaja/:clientId', (req, res) => {
  const client = ownerAccess(req, res);
  if (!client) return;
  // Waiting requests first (they need a call), then newest first.
  const quotes = readQuotes(client.id).sort((a, b) => (a.handledAt ? 1 : 0) - (b.handledAt ? 1 : 0) || new Date(b.createdAt) - new Date(a.createdAt));
  res.type('html').send(renderOwnerPage(client, quotes, monthStats(client, monthKey()), { onlyWaiting: req.query.nayta === 'odottavat' }));
});

app.post('/omistaja/:clientId/hoidettu/:quoteId', async (req, res) => {
  const client = ownerAccess(req, res);
  if (!client) return;
  if (QUOTE_ID.test(req.params.quoteId)) await markHandledById(client.id, req.params.quoteId);
  const back = `/omistaja/${client.id}?k=${encodeURIComponent(String(req.query.k))}${req.query.nayta === 'odottavat' ? '&nayta=odottavat' : ''}`;
  res.redirect(303, back);
});

// Admin page (only for you): all clients, numbers, costs, problems.
app.get('/admin', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (!adminKeyMatches(String(req.query.k || ''))) return res.status(404).send('Not found');
  const month = /^\d{4}-\d{2}$/.test(String(req.query.m || '')) ? req.query.m : monthKey();
  const message = req.query.robot ? '▶ Email robot started. It sends within ~20 minutes (never more than 15 new emails per day).' : req.query.sent ? `Report for ${req.query.sent} sent (${req.query.mode || 'ok'}).` : req.query.err ? (/^email robot/.test(String(req.query.err)) ? `⚠️ ${req.query.err}` : `Report failed: ${req.query.err}`) : '';
  let sales = null;
  try {
    sales = require('./leadboard').salesSummary(await require('./leadstatus').load());
  } catch (err) {
    console.error('[admin] sales numbers failed:', err.message);
  }
  res.type('html').send(renderAdminPage({ month, keyStatus, startedAt, message, sales }));
});

app.post('/admin/report/:clientId', async (req, res) => {
  if (!adminKeyMatches(String(req.query.k || ''))) return res.status(404).send('Not found');
  const client = loadClient(req.params.clientId);
  const month = /^\d{4}-\d{2}$/.test(String(req.query.m || '')) ? req.query.m : monthKey();
  const back = `/admin?k=${encodeURIComponent(String(req.query.k))}&m=${month}`;
  if (!client) return res.redirect(303, `${back}&err=unknown+client`);
  const { result } = await sendReport(client, month);
  res.redirect(303, result.ok ? `${back}&sent=${encodeURIComponent(client.id + ' ' + month)}&mode=${result.mode}` : `${back}&err=${encodeURIComponent(result.error || 'error')}`);
});

// Customer attaches a photo in the chat (already made smaller and turned into JPEG in the browser).
app.post('/api/photo/:clientId', express.raw({ type: 'image/jpeg', limit: '4mb' }), checkClientAndOrigin, async (req, res) => {
  const client = req.client;
  if (client.config.photos === false) return res.status(403).json({ error: 'Photos are off for this business' });
  const rate = checkRate(client.id, req.ip);
  if (rate) return res.status(429).json({ error: 'Too many requests' });
  const conversationId = String(req.get('X-Conversation-Id') || '');
  const saved = savePhoto(client.id, conversationId, req.body);
  if (!saved.ok) return res.status(400).json({ error: saved.error });
  await attachLatePhoto(client.id, conversationId, saved.id).catch(() => null);
  res.json({ ok: true });
});

// Photo links: from the owner's email (quote token) or the owner page (owner key).
function sendPhotoFile(res, file) {
  res.set('Cache-Control', 'private, max-age=3600');
  res.set('Referrer-Policy', 'no-referrer');
  res.type('jpg').sendFile(file);
}
app.get('/kuva/:clientId/:quoteId/:photoId', (req, res) => {
  const client = loadClient(req.params.clientId);
  const record = client && QUOTE_ID.test(req.params.quoteId) && findQuote(client.id, req.params.quoteId, String(req.query.t || ''));
  const file = record && photoFile(client.id, record, req.params.photoId);
  if (!file) return res.sendStatus(404);
  sendPhotoFile(res, file);
});
app.get('/omistaja/:clientId/kuva/:quoteId/:photoId', (req, res) => {
  const client = ownerAccess(req, res);
  if (!client) return;
  const record = readQuotes(client.id).find((q) => q.id === req.params.quoteId);
  const file = record && photoFile(client.id, record, req.params.photoId);
  if (!file) return res.sendStatus(404);
  sendPhotoFile(res, file);
});

// ---------- new-client questionnaire (public, needs an invite link) ----------
function linkExpiredPage() {
  return handledPage(null, 'Linkki ei ole voimassa', 'Linkki on vanhentunut tai virheellinen. Pyydä uusi linkki.');
}
app.get('/aloitus/:token', (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!onboarding.inviteValid(req.params.token)) return res.status(404).type('html').send(linkExpiredPage());
  res.type('html').send(onboarding.renderForm(req.params.token, { language: 'fi' }));
});
app.post('/aloitus/:token', async (req, res) => {
  if (!onboarding.inviteValid(req.params.token)) return res.status(404).type('html').send(linkExpiredPage());
  if (req.body && req.body.website2) return res.type('html').send(onboarding.renderThanks()); // robot filled the hidden field
  if (checkRate('onboarding', req.ip)) return res.status(429).send('Liian monta yritystä, odota hetki.');
  const form = onboarding.cleanForm(req.body);
  const problems = onboarding.formProblems(form);
  if (problems.length) return res.type('html').send(onboarding.renderForm(req.params.token, form, problems));
  const draft = onboarding.newDraft(form, req.ip);
  res.type('html').send(onboarding.renderThanks());
  alert('new-client', null, `New client form: ${form.businessName}`, `${form.ownerName} sent the questionnaire. Review it on your admin page:\n${adminLink()}`);
  // The AI writes the info sheet in the background (takes ~10-30 s).
  try {
    draft.info = await writeInfoSheet(form);
    draft.aiWritten = true;
  } catch (err) {
    console.error('[onboarding] AI could not write the info sheet:', err.message);
  }
  draft.status = 'ready';
  onboarding.saveDraft(draft);
});

// ---------- admin: invites, drafts, editing clients ----------
function adminOnly(req, res) {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  if (adminKeyMatches(String(req.query.k || ''))) return true;
  res.status(404).send('Not found');
  return false;
}
const adminBack = (req) => `k=${encodeURIComponent(String(req.query.k))}`;

app.post('/admin/invite', (req, res) => {
  if (!adminOnly(req, res)) return;
  const link = `${require('./urls').publicBaseUrl()}/aloitus/${onboarding.createInviteToken()}`;
  res.type('html').send(renderInvitePage(link, onboarding.INVITE_DAYS));
});

app.get('/admin/draft/:id', (req, res) => {
  if (!adminOnly(req, res)) return;
  const draft = onboarding.loadDraft(req.params.id);
  if (!draft) return res.status(404).send('Draft not found');
  res.type('html').send(renderDraftPage(draft));
});

app.post('/admin/draft/:id/create', (req, res) => {
  if (!adminOnly(req, res)) return;
  const draft = onboarding.loadDraft(req.params.id);
  if (!draft) return res.status(404).send('Draft not found');
  const id = String(req.body.clientId || '').trim().toLowerCase();
  const problems = [];
  if (!isValidClientId(id)) problems.push('Client ID: use lowercase letters, numbers and dashes (2–50 characters)');
  else if (loadClientRaw(id)) problems.push(`Client ID "${id}" is already used`);
  const config = configFromEditor(req.body, { ...onboarding.configFromAnswers(draft.form), draft: true });
  if (!problems.length) problems.push(...saveClient(id, config, req.body.info));
  if (problems.length) {
    draft.info = String(req.body.info || draft.info);
    return res.type('html').send(renderDraftPage(draft, { problems }));
  }
  draft.status = 'created';
  draft.clientId = id;
  onboarding.saveDraft(draft);
  res.redirect(303, `/admin/client/${id}?${adminBack(req)}&created=1`);
});

app.get('/admin/client/:id', (req, res) => {
  if (!adminOnly(req, res)) return;
  const raw = loadClientRaw(req.params.id);
  if (!raw) return res.status(404).send('Client not found');
  const message = req.query.created ? 'Test bot created. Test-chat with it, then press "Approve" to make it live.' : req.query.saved ? 'Saved.' : '';
  res.type('html').send(renderClientEditPage(raw, { message }));
});

app.post('/admin/client/:id', (req, res) => {
  if (!adminOnly(req, res)) return;
  const raw = loadClientRaw(req.params.id);
  if (!raw) return res.status(404).send('Client not found');
  const config = configFromEditor(req.body, raw.config);
  const problems = saveClient(raw.id, config, req.body.info);
  if (problems.length) return res.type('html').send(renderClientEditPage({ ...raw, config, info: req.body.info }, { problems }));
  res.redirect(303, `/admin/client/${raw.id}?${adminBack(req)}&saved=1`);
});

app.get('/admin/client/:id/export.csv', (req, res) => {
  if (!adminOnly(req, res)) return;
  const raw = loadClientRaw(req.params.id);
  if (!raw) return res.status(404).send('Client not found');
  res.set('Content-Disposition', `attachment; filename="${raw.id}-tarjouspyynnot.csv"`);
  res.type('text/csv; charset=utf-8').send(quotesCsv(raw.id));
});

app.post('/admin/client/:id/remove', (req, res) => {
  if (!adminOnly(req, res)) return;
  const raw = loadClientRaw(req.params.id);
  if (!raw) return res.status(404).send('Client not found');
  if (String(req.body.confirm || '').trim() !== raw.id) {
    return res.type('html').send(renderClientEditPage(raw, { problems: [`Not removed: type the client ID "${raw.id}" exactly to confirm.`] }));
  }
  res.type('html').send(require('./admin').renderRemovedPage(removeClient(raw.id)));
});

app.post('/admin/client/:id/live', (req, res) => {
  if (!adminOnly(req, res)) return;
  const raw = loadClientRaw(req.params.id);
  if (!raw) return res.status(404).send('Client not found');
  const config = { ...raw.config };
  if (req.body.live === '1') delete config.draft;
  else config.draft = true;
  const problems = saveClient(raw.id, config, raw.info);
  if (problems.length) return res.type('html').send(renderClientEditPage(raw, { problems }));
  res.redirect(303, `/admin/client/${raw.id}?${adminBack(req)}&saved=1`);
});

// "▶ Start the email robot now" button on the admin page (never sends more than 15 new emails a day).
app.post('/admin/outreach/start', async (req, res) => {
  if (!adminOnly(req, res)) return;
  const back = `/admin?k=${encodeURIComponent(String(req.query.k))}`;
  try {
    if (!(process.env.GITHUB_TOKEN || '').trim()) throw new Error('GITHUB_TOKEN is not set on Render');
    await require('./outreach-trigger').startOutreach();
    res.redirect(303, `${back}&robot=started`);
  } catch (err) {
    res.redirect(303, `${back}&err=${encodeURIComponent(`email robot did not start: ${err.message}`)}`);
  }
});

// ---------- lead board (sales key or admin key) ----------
// Opens with the sales key (safe to share with salespeople) or the admin key.
function salesOnly(req, res) {
  res.set('Cache-Control', 'no-store');
  res.set('Referrer-Policy', 'no-referrer');
  const k = String(req.query.k || '');
  if (require('./leads').salesKeyMatches(k) || adminKeyMatches(k)) return true;
  res.status(404).send('Not found');
  return false;
}
const leadStatus = require('./leadstatus');
const leadBoard = require('./leadboard');
app.get('/leads', async (req, res) => {
  if (!salesOnly(req, res)) return;
  const filter = leadStatus.STATUS_IDS.includes(req.query.f) ? req.query.f : '';
  const message = req.query.saved ? { ok: true, text: `Saved: ${String(req.query.saved).slice(0, 80)}` } : req.query.err ? { ok: false, text: `Not saved: ${String(req.query.err).slice(0, 200)}` } : null;
  res.type('html').send(leadBoard.renderBoard({ statuses: await leadStatus.load(), key: String(req.query.k), filter, query: String(req.query.q || '').slice(0, 80), message, storage: leadStatus.info() }));
});
app.post('/leads/status/:businessId', async (req, res) => {
  if (!salesOnly(req, res)) return;
  const id = req.params.businessId;
  const lead = /^\d{7}-\d$/.test(id) && require('./leads').findLead(id);
  if (!lead) return res.status(404).send('Not found');
  const result = await leadStatus.setStatus(id, { status: String(req.body.status || ''), seller: req.body.seller, note: req.body.note });
  const f = leadStatus.STATUS_IDS.includes(req.query.f) ? `&f=${req.query.f}` : '';
  const q = req.query.q ? `&q=${encodeURIComponent(String(req.query.q))}` : '';
  const msg = result.ok ? `&saved=${encodeURIComponent(lead.name)}` : `&err=${encodeURIComponent(result.error)}`;
  res.redirect(303, `/leads?k=${encodeURIComponent(String(req.query.k))}${f}${q}${msg}#c-${id}`);
});
app.get('/leads.xlsx', async (req, res) => {
  if (!salesOnly(req, res)) return;
  const name = `leads-${new Date().toISOString().slice(0, 10)}.xlsx`;
  res.set('Content-Disposition', `attachment; filename="${name}"`);
  res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').send(leadBoard.leadsXlsx(await leadStatus.load()));
});
app.get('/leads/viesti/:businessId', (req, res) => {
  if (!salesOnly(req, res)) return;
  const leads = require('./leads');
  const lead = leads.findLead(req.params.businessId);
  if (!lead || !lead.email) return res.status(404).send('Not found');
  res.type('html').send(leads.renderEmailPage(lead, String(req.query.k), (title, body) => require('./admin').adminShell(title, body, { adminLinkShown: false })));
});

// Sales guide for salespeople (no secrets on it).
app.get('/myynti', (req, res) => {
  res.type('html').send(require('./sales').renderSalesGuide());
});

// Demo page: a simple fake website for the business, with the chat on it.
app.get('/demo/:clientId', (req, res) => {
  const client = loadClient(req.params.clientId);
  if (!client) return res.status(404).send('Unknown client');
  res.type('html').send(renderDemoPage(client, { fromEmail: req.query.kokeile === '1' }));
});

app.listen(PORT, () => {
  console.log(`\nQuoteBot is running at http://localhost:${PORT}`);
  startCleanupSchedule();
  startReportSchedule();
  startReminderSchedule();
  require('./outreach-trigger').startOutreachSchedule();
  require('./leadsdata').startRefresh(); // the lead list stays fresh without redeploying

  const ids = listClientIds();
  const ok = ids.filter((id) => loadClient(id));
  const broken = ids.filter((id) => !ok.includes(id));
  console.log(`Clients loaded (${ok.length}): ${ok.join(', ') || 'none'}`);
  if (ok.length) console.log(`Demo page: http://localhost:${PORT}/demo/${ok[0]}`);
  console.log(`Admin page (private, only for you): ${adminLink()}`);
  console.log('Owner pages (private links, do not share):');
  for (const id of ok) console.log(`  ${id}: ${ownerLink(loadClient(id))}`);
  if (!process.env.OWNER_LINK_SECRET) console.log('Note: OWNER_LINK_SECRET is not set; owner links change if the data folder is wiped.');
  if (broken.length) console.log(`Clients with problems (see errors above): ${broken.join(', ')}`);

  if (!process.env.RESEND_API_KEY) console.log('Note: RESEND_API_KEY is not set — owner emails will be printed here instead.');

  console.log('Checking the AI key...');
  checkKey().then((r) => {
    keyStatus.result = r;
    keyStatus.at = new Date().toISOString();
    if (r.ok) console.log('✅ AI key works. The bot is ready.\n');
    else if (r.reason === 'missing') console.log('❌ No AI key. Put ANTHROPIC_API_KEY in the .env file.\n');
    else if (r.reason === 'not-a-key')
      console.log('❌ The text in .env is not a key. A key starts with "sk-ant-" and has no spaces. Put the key in again.\n');
    else if (r.status === 401) console.log('❌ Anthropic says this key is wrong or deleted. Make a new key and put it in again.\n');
    else console.log(`❌ AI check failed (${r.status || ''}): ${r.message}\n`);
    if (!r.ok && r.reason !== 'missing') alert('ai-key', null, 'The AI key failed the startup check', `Startup check result: ${r.reason} ${r.status || ''} ${r.message || ''}`);
  });
});
