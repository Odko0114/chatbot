// Handles a finished quote request from the AI:
// 1. checks the details (the AI can make mistakes, so we never trust it blindly)
// 2. saves it to /data/<client-id>/quotes.json
// 3. emails the business owner straight away
//
// The text we return goes back to the AI, which then tells the customer.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { clientDataDir } = require('./storage');
const { sendEmail } = require('./email');
const { alert } = require('./alerts');
const { publicBaseUrl } = require('./urls');
const { listPhotos } = require('./photos');

const FIELDS = {
  name: { label: 'Nimi', max: 100, required: true },
  phone: { label: 'Puhelin', max: 40, required: true },
  area: { label: 'Osoite / alue', max: 200, required: true },
  job_type: { label: 'Työ', max: 80, required: true },
  job_details: { label: 'Lisätiedot', max: 1500, required: true },
  preferred_timing: { label: 'Toivottu ajankohta', max: 200, required: true },
  email: { label: 'Sähköposti', max: 120, required: false },
};

// ---------- checking ----------
function clean(value, max) {
  return String(value ?? '')
    .replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, ' ') // remove invisible control characters
    .trim()
    .slice(0, max);
}

// Returns { ok: true, quote } or { ok: false, message } (the message is for the AI).
function validate(input) {
  const q = {};
  const missing = [];
  for (const [field, rule] of Object.entries(FIELDS)) {
    q[field] = clean(input[field], rule.max);
    if (rule.required && !q[field]) missing.push(field);
  }
  if (missing.length) {
    return { ok: false, message: `Not sent: missing ${missing.join(', ')}. Ask the customer for this, then try again.` };
  }
  // One-line fields: no line breaks (they go into the email subject line).
  for (const f of ['name', 'phone', 'job_type', 'email']) q[f] = q[f].replace(/\s*\n\s*/g, ' ');

  const digits = q.phone.replace(/\D/g, '');
  if (!/^[+\d][\d\s\-()/.]*$/.test(q.phone) || digits.length < 6 || digits.length > 15) {
    return { ok: false, message: 'Not sent: the phone number does not look valid. Politely ask the customer to check their phone number.' };
  }
  if (q.email && !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(q.email)) {
    return { ok: false, message: 'Not sent: the email address does not look valid. Ask the customer to check it, or send without email if they prefer.' };
  }
  q.customer_language = ['en', 'sv'].includes(input.customer_language) ? input.customer_language : 'fi';
  return { ok: true, quote: q };
}

// ---------- saving ----------
function quotesFile(clientId) {
  return path.join(clientDataDir(clientId), 'quotes.json');
}

function readQuotes(clientId) {
  const file = quotesFile(clientId);
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    // Never overwrite a damaged file: keep a copy so nothing is lost.
    const backup = `${file}.damaged-${Date.now()}`;
    fs.copyFileSync(file, backup);
    console.error(`[quotes] ${file} was damaged. A copy was saved as ${backup}.`);
    return [];
  }
}

// Writes to a temporary file first, then swaps it in. So if the server stops
// in the middle of writing, the old file is still complete.
function writeQuotes(clientId, quotes) {
  const file = quotesFile(clientId);
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(quotes, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// Only one save at a time, so two customers at the same moment can't overwrite each other.
let queue = Promise.resolve();
function withLock(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

// ---------- the email ----------
function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// One-click link the owner uses to mark a request as handled (opens a confirm page).
function handledLink(client, record) {
  if (!record.handleToken) return null;
  return `${publicBaseUrl()}/hoidettu/${client.id}/${record.id}?t=${record.handleToken}`;
}

function buildEmail(client, record, { reminder = false } = {}) {
  const q = record.quote;
  const when = new Date(record.createdAt).toLocaleString('fi-FI', { timeZone: 'Europe/Helsinki', dateStyle: 'short', timeStyle: 'short' });
  const subject = (reminder
    ? `Muistutus: ${q.name} odottaa yhteydenottoa – ${q.job_type}`
    : `Uusi tarjouspyyntö: ${q.name} – ${q.job_type}`
  ).slice(0, 150);
  const link = handledLink(client, record);
  const photoLinks = (record.photos || []).map((p) => `${publicBaseUrl()}/kuva/${client.id}/${record.id}/${p}?t=${record.handleToken}`);
  const langNote = { en: 'Asiakas kirjoitti englanniksi.', sv: 'Asiakas kirjoitti ruotsiksi.' }[q.customer_language] || '';

  const rows = Object.entries(FIELDS)
    .filter(([f]) => q[f])
    .map(([f, rule]) => [rule.label, q[f]]);

  const text = [
    reminder
      ? `Muistutus: tätä tarjouspyyntöä (${when}) ei ole vielä merkitty hoidetuksi.`
      : `Uusi tarjouspyyntö verkkosivujen chatista (${when}).`,
    ...(langNote ? [langNote] : []),
    '',
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    ...(photoLinks.length ? [`Kuvat (${photoLinks.length}):`, ...photoLinks, ''] : []),
    'Soita asiakkaalle mahdollisimman pian – nopea vastaus voittaa työn.',
    ...(link ? ['', `Kun olet ottanut yhteyttä, merkitse pyyntö hoidetuksi: ${link}`] : []),
    '',
    `Kaikki tarjouspyynnöt yhdellä sivulla: ${require('./owner').ownerLink(client)}`,
    '',
    `– ${client.config.businessName}:n chat-avustaja`,
  ].join('\n');

  const phoneHref = q.phone.replace(/[^\d+]/g, '');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2328">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:10px;overflow:hidden;border:1px solid #e3e6ea">
  <div style="background:${esc(client.config.brandColor)};color:#fff;padding:18px 22px">
    <div style="font-size:13px;opacity:.9">${reminder ? '⏰ Muistutus · ei vielä hoidettu' : 'Uusi tarjouspyyntö'} · ${esc(when)}</div>
    <div style="font-size:22px;font-weight:bold;margin-top:4px">${esc(q.name)} – ${esc(q.job_type)}</div>
  </div>
  <div style="padding:20px 22px">
    <a href="tel:${esc(phoneHref)}" style="display:inline-block;background:${esc(client.config.brandColor)};color:#fff;text-decoration:none;padding:12px 20px;border-radius:8px;font-weight:bold;font-size:17px">📞 Soita: ${esc(q.phone)}</a>
    ${langNote ? `<p style="margin:16px 0 0;color:#9a6700">${esc(langNote)}</p>` : ''}
    <table style="width:100%;border-collapse:collapse;margin-top:18px;font-size:15px">
      ${rows
        .map(
          ([label, value]) =>
            `<tr><td style="padding:8px 12px 8px 0;color:#6b7580;vertical-align:top;white-space:nowrap;border-top:1px solid #eef0f2">${esc(label)}</td><td style="padding:8px 0;border-top:1px solid #eef0f2;white-space:pre-wrap">${esc(value)}</td></tr>`
        )
        .join('')}
    </table>
    ${
      photoLinks.length
        ? `<p style="margin:18px 0 6px;font-size:14px;font-weight:bold">📷 Asiakkaan kuvat (${photoLinks.length})</p>
    <div>${photoLinks.map((u) => `<a href="${esc(u)}" style="display:inline-block;margin:0 6px 6px 0"><img src="${esc(u)}" alt="Kuva" width="120" height="120" style="width:120px;height:120px;object-fit:cover;border-radius:8px;border:1px solid #e3e6ea"></a>`).join('')}</div>`
        : ''
    }
    <p style="margin:20px 0 0;font-size:14px;color:#52606d">Soita asiakkaalle mahdollisimman pian – nopea vastaus voittaa työn.</p>
    ${
      link
        ? `<p style="margin:18px 0 0"><a href="${esc(link)}" style="display:inline-block;border:2px solid ${esc(client.config.brandColor)};color:${esc(client.config.brandColor)};text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:bold;font-size:15px">✓ Merkitse hoidetuksi</a></p>
    <p style="margin:8px 0 0;font-size:12.5px;color:#8a949e">Kun pyyntö on merkitty hoidetuksi, siitä ei tule muistutusta.</p>`
        : ''
    }
    <p style="margin:18px 0 0;font-size:14px"><a href="${esc(require('./owner').ownerLink(client))}" style="color:${esc(client.config.brandColor)};font-weight:bold">Avaa kaikki tarjouspyynnöt →</a></p>
  </div>
</div>
<p style="text-align:center;font-size:12px;color:#8a949e">${esc(client.config.businessName)}:n chat-avustaja</p>
</body></html>`;

  return { subject, text, html };
}

// Who gets the owner emails. Demo companies (demo.isFictional) send to DEMO_OWNER_EMAIL if it is
// set (e.g. your own inbox, for filming sales videos). Real clients always use their ownerEmail.
// ownerEmail in config.json can be one address or a list: ["owner@firma.fi", "worker@firma.fi"].
function ownerRecipient(client) {
  if (client.config.demo && client.config.demo.isFictional && process.env.DEMO_OWNER_EMAIL) return [process.env.DEMO_OWNER_EMAIL];
  const e = client.config.ownerEmail;
  return Array.isArray(e) ? e : [e];
}

// ---------- confirmation email to the customer ----------
// Only sent when the customer gave an email. To stop anyone from using this to send
// spam or phishing to other people's addresses, it never repeats links or long
// customer-written text, and each address gets at most one confirmation per day.
const confirmedRecently = new Map(); // email -> time

function safeShort(text, max) {
  return String(text || '')
    .replace(/https?:\/\/\S+|www\.\S+|\S+\.(fi|com|net|org|io|ru)\b\S*/gi, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, max);
}

function buildCustomerEmail(client, record) {
  const q = record.quote;
  const c = client.config;
  const lang = q.customer_language;
  const first = safeShort(q.name.split(/\s+/)[0], 30).replace(/[^\p{L}\-']/gu, '');
  const job = safeShort(q.job_type, 60);
  const contact = [c.contact.phone, c.contact.email].filter(Boolean).join(' / ');
  const subject = {
    en: `Thank you for your quote request – ${c.businessName}`,
    sv: `Tack för din offertförfrågan – ${c.businessName}`,
  }[lang] || `Kiitos tarjouspyynnöstä – ${c.businessName}`;
  const sv = [
    `Hej${first ? ' ' + first : ''},`,
    '',
    `Tack! ${c.businessName} har tagit emot din offertförfrågan${job ? ` (${job})` : ''}.`,
    'Vi kontaktar dig snart per telefon för att komma överens om detaljerna.',
    '',
    `Om något i förfrågan är fel, svara på detta mejl eller kontakta oss: ${contact}.`,
    '',
    'Med vänliga hälsningar',
    c.businessName,
  ];
  const lines = lang === 'sv' ? sv : lang === 'en'
    ? [
        `Hi${first ? ' ' + first : ''},`,
        '',
        `Thank you! ${c.businessName} has received your quote request${job ? ` (${job})` : ''}.`,
        'We will contact you by phone soon to agree on the details.',
        '',
        `If something in your request is wrong, just reply to this email or contact us: ${contact}.`,
        '',
        `Best regards,`,
        c.businessName,
      ]
    : [
        `Hei${first ? ' ' + first : ''},`,
        '',
        `Kiitos! ${c.businessName} on vastaanottanut tarjouspyyntösi${job ? ` (${job})` : ''}.`,
        'Otamme sinuun pian yhteyttä puhelimitse ja sovimme tarkemmin.',
        '',
        `Jos tiedoissa on virhe, vastaa tähän viestiin tai ota yhteyttä: ${contact}.`,
        '',
        'Ystävällisin terveisin',
        c.businessName,
      ];
  const text = lines.join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2328">
<div style="max-width:520px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e3e6ea">
<div style="background:${esc(c.brandColor)};color:#fff;padding:18px 22px;font-size:18px;font-weight:bold">${esc(c.businessName)}</div>
<div style="padding:20px 22px;font-size:15px;line-height:1.6">${lines.map((l) => (l ? esc(l) : '&nbsp;')).join('<br>')}</div>
</div></body></html>`;
  return { subject, text, html };
}

async function sendCustomerConfirmation(client, record) {
  const to = record.quote.email;
  if (!to || client.config.customerConfirmation === false) return null;
  const key = to.toLowerCase();
  const prev = confirmedRecently.get(key);
  if (prev && Date.now() - prev < 24 * 60 * 60 * 1000) return { ok: false, error: 'already confirmed today' };
  confirmedRecently.set(key, Date.now());
  const email = buildCustomerEmail(client, record);
  // Show the business name as the sender; replies go to the business, not to us.
  const fromAddress = (process.env.EMAIL_FROM || 'QuoteBot <onboarding@resend.dev>').match(/<([^>]+)>/);
  return sendEmail({
    to,
    subject: email.subject,
    text: email.text,
    html: email.html,
    replyTo: client.config.contact.email || undefined,
    from: `${client.config.businessName.replace(/[<>"]/g, '')} <${fromAddress ? fromAddress[1] : 'onboarding@resend.dev'}>`,
  });
}

// ---------- main ----------
async function handleQuoteRequest(client, input, { conversationId } = {}) {
  const check = validate(input || {});
  if (!check.ok) return check;
  const quote = check.quote;

  const result = await withLock(() => {
    const quotes = readQuotes(client.id);
    // Same customer, same conversation, in the last 30 minutes = don't send twice.
    const samePhone = quote.phone.replace(/\D/g, '');
    const duplicate = quotes.find(
      (r) =>
        r.conversationId === conversationId &&
        r.quote.phone.replace(/\D/g, '') === samePhone &&
        Date.now() - new Date(r.createdAt).getTime() < 30 * 60 * 1000
    );
    if (duplicate) return { duplicate };

    const record = {
      id: crypto.randomUUID(),
      createdAt: new Date().toISOString(),
      conversationId,
      quote,
      email: { status: 'pending' },
      handleToken: crypto.randomBytes(24).toString('hex'),
      photos: listPhotos(client.id, conversationId),
      handledAt: null,
      reminderSentAt: null,
    };
    quotes.push(record);
    writeQuotes(client.id, quotes);
    return { record };
  });

  if (result.duplicate) {
    return { ok: true, message: 'Already sent to the owner earlier in this conversation. Do not send again. Tell the customer the owner will contact them soon.' };
  }

  const record = result.record;
  const email = buildEmail(client, record);
  const sent = await sendEmail({
    to: ownerRecipient(client),
    subject: email.subject,
    text: email.text,
    html: email.html,
    replyTo: quote.email || undefined,
  });

  // Note the email result in quotes.json.
  await withLock(() => {
    const quotes = readQuotes(client.id);
    const r = quotes.find((x) => x.id === record.id);
    if (r) {
      r.email = sent.ok ? { status: 'sent', mode: sent.mode, at: new Date().toISOString() } : { status: 'failed', error: sent.error };
      writeQuotes(client.id, quotes);
    }
  });

  if (sent.ok) {
    console.log(`[quote] ${client.id}: saved and ${sent.mode === 'resend' ? 'emailed to ' + ownerRecipient(client).join(', ') : 'printed above'} (${quote.name}, ${quote.job_type})`);
  } else {
    console.error(`[quote] ${client.id}: SAVED, BUT THE EMAIL FAILED: ${sent.error}. Check data/${client.id}/quotes.json and contact the owner.`);
    alert(
      'quote-email-failed',
      client.id,
      `Quote request NOT emailed to ${client.config.businessName}`,
      `A customer asked for a quote, but the email to the owner failed.\nError: ${sent.error}\n\nCustomer: ${quote.name}, ${quote.phone}\nJob: ${quote.job_type}, ${quote.area}\nTiming: ${quote.preferred_timing}\n\nPlease forward this to the owner (${client.config.ownerEmail}) right away.`
    );
  }
  // Confirmation to the customer (only if they gave an email). A failure here is not serious.
  const confirmation = await sendCustomerConfirmation(client, record).catch((err) => ({ ok: false, error: err.message }));
  if (confirmation && !confirmation.ok) console.warn(`[quote] ${client.id}: customer confirmation not sent: ${confirmation.error}`);
  // The request is safely saved either way, so the customer gets the same answer.
  return { ok: true, message: 'Saved and sent to the owner. Tell the customer the owner will contact them soon.' };
}

// ---------- "handled" button ----------
function tokenMatches(record, token) {
  if (!record || !record.handleToken || typeof token !== 'string' || token.length !== record.handleToken.length) return false;
  return crypto.timingSafeEqual(Buffer.from(token), Buffer.from(record.handleToken));
}

function findQuote(clientId, id, token) {
  const r = readQuotes(clientId).find((x) => x.id === id);
  return tokenMatches(r, token) ? r : null;
}

// Returns the updated record, or null if the link is wrong.
async function markHandled(clientId, id, token) {
  return withLock(() => {
    const quotes = readQuotes(clientId);
    const r = quotes.find((x) => x.id === id);
    if (!tokenMatches(r, token)) return null;
    if (!r.handledAt) {
      r.handledAt = new Date().toISOString();
      writeQuotes(clientId, quotes);
    }
    return r;
  });
}

// Used by the owner page (already checked the owner's secret link).
async function markHandledById(clientId, id) {
  return withLock(() => {
    const quotes = readQuotes(clientId);
    const r = quotes.find((x) => x.id === id);
    if (r && !r.handledAt) {
      r.handledAt = new Date().toISOString();
      writeQuotes(clientId, quotes);
    }
    return r || null;
  });
}

// A photo arrived after the quote request was already sent: add it to that request.
async function attachLatePhoto(clientId, conversationId, photoId) {
  return withLock(() => {
    const quotes = readQuotes(clientId);
    const r = quotes.filter((x) => x.conversationId === conversationId).pop();
    if (r) {
      r.photos = [...(r.photos || []), photoId];
      writeQuotes(clientId, quotes);
    }
    return r || null;
  });
}

// Used by the reminder job.
async function updateQuote(clientId, id, changes) {
  return withLock(() => {
    const quotes = readQuotes(clientId);
    const r = quotes.find((x) => x.id === id);
    if (r) {
      Object.assign(r, changes);
      writeQuotes(clientId, quotes);
    }
    return r;
  });
}

module.exports = {
  handleQuoteRequest,
  validate,
  buildEmail,
  buildCustomerEmail,
  readQuotes,
  ownerRecipient,
  findQuote,
  markHandled,
  markHandledById,
  attachLatePhoto,
  updateQuote,
  handledLink,
};
