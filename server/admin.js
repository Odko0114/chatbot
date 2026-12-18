// Your admin page: all clients, numbers, costs and problems in one place.
// Access by a secret link (like the owner page): /admin?k=<key>
// The key comes from OWNER_LINK_SECRET; change ADMIN_LINK_VERSION on Render to replace a leaked link.

const crypto = require('crypto');
const { listClientIds, loadClient } = require('./clients');
const { readQuotes } = require('./quotes');
const { readJsonLines, monthKey } = require('./storage');
const { monthStats } = require('./report');
const { monthlyCount } = require('./limits');
const { costUsd, EUR_PER_USD } = require('./pricing');
const { ownerLink } = require('./owner');
const { recentAlerts } = require('./alerts');
const { publicBaseUrl } = require('./urls');

// Same secret as the owner links (see owner.js).
const { linkSecret: secret } = require('./owner');

function adminKey() {
  const version = process.env.ADMIN_LINK_VERSION || '1';
  return crypto.createHmac('sha256', secret()).update(`admin:${version}`).digest('base64url').slice(0, 40);
}

function adminKeyMatches(key) {
  const expected = adminKey();
  if (typeof key !== 'string' || key.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected));
}

function adminLink() {
  return `${publicBaseUrl()}/admin?k=${adminKey()}`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function shiftMonth(month, delta) {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + delta, 15));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function ago(iso) {
  if (!iso) return '–';
  const min = Math.round((Date.now() - new Date(iso)) / 60000);
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

function clientRow(client, month) {
  const s = monthStats(client, month);
  const usage = readJsonLines(client.id, `usage-${month}.jsonl`);
  const stats = readJsonLines(client.id, `stats-${month}.jsonl`);
  const eur = usage.reduce((sum, u) => sum + costUsd(u), 0) * EUR_PER_USD;
  const allQuotes = readQuotes(client.id);
  const waiting = allQuotes.filter((q) => !q.handledAt).length;
  const failed = allQuotes.filter((q) => q.email && q.email.status === 'failed').length;
  const used = monthlyCount(client.id, month);
  const limit = client.config.monthlyMessageLimit;
  const times = [...stats.map((x) => x.ts), ...allQuotes.map((q) => q.createdAt)].sort();
  return {
    client,
    fictional: !!(client.config.demo && client.config.demo.isFictional),
    conversations: s.conversations,
    quotes: s.quotes.length,
    afterHours: s.afterHours,
    waiting,
    failed,
    used,
    limit,
    pct: limit ? Math.round((used / limit) * 100) : 0,
    eur,
    last: times[times.length - 1] || null,
  };
}

// The sales numbers (all time): robot, funnel, salespeople.
function salesSection(s) {
  const pct = (a, b) => (b ? `${Math.round((a / b) * 100)} %` : '–');
  const step = (n, label, of) => `<div class="step"><b>${n}</b><span>${esc(label)}</span>${of !== undefined ? `<small>${pct(n, of)} of previous</small>` : ''}</div>`;
  const updated = s.listUpdated ? new Date(s.listUpdated) : null;
  const stale = !updated || Date.now() - updated > 2 * 864e5;
  const when = updated ? updated.toLocaleString('fi-FI', { timeZone: 'Europe/Helsinki', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'never';
  return `<h2>Sales (all time)</h2>
<div class="box">
<div class="funnel">${step(s.contacted, 'contacted')}${step(s.replied, 'replied', s.contacted)}${step(s.calls, 'calls booked', s.replied)}${step(s.trials, 'free trials', s.calls)}${step(s.clients, 'clients', s.trials)}</div>
<div class="robot">🤖 <b>Robot:</b> ${s.robotMode === 'live' ? `🟢 live: emails companies Mon–Fri at ${esc(require('./outreach-trigger').SEND_AT)}` : '🟡 test mode: emails go only to the project Gmail'} ·
emailed ${s.robotEmailed} companies (${s.robotThisWeek} in the last 7 days, ${s.reminders || 0} reminders sent)<br>
🚫 <b>Will never be emailed again:</b> ${s.asked} asked us to stop${s.complaints ? ` (<b class="bad">${s.complaints} complaint</b>)` : ''} · ${s.blocked} blocked us · ${s.failed} bad address${s.failed === 1 ? '' : 'es'}<br>
${s.blockedThisWeek >= 2 ? `<span class="bad"><b>⚠️ ${s.blockedThisWeek} companies' mail servers blocked us this week.</b> Our emails may be landing in spam: tell Claude.</span><br>` : ''}
📋 <b>Lead list:</b> ${s.found} companies found · <b>${s.contactable} ready to contact</b> · ${s.haveChat} already have a chat ·
<span class="${stale ? 'warn' : ''}">updated ${esc(when)}${stale ? ' ⚠️ the daily robot has not run for 2 days: check GitHub → Actions' : ''}</span><br>
<form method="post" action="/admin/outreach/start?k=${esc(adminKey())}" style="display:inline"><button style="margin-top:6px;background:#fff;border:1.5px solid #0f6475;color:#0f6475;border-radius:8px;padding:5px 10px;font-weight:600;cursor:pointer;font-family:inherit">▶ Start the email robot now</button></form>
<small>Safe to press: it never sends more than 15 new emails per day.</small></div>
${
  (s.flagged || []).length
    ? `<details open style="padding:0 14px 12px"><summary style="cursor:pointer;font-weight:700;padding:6px 0">🚫 Do not contact: ${s.flagged.length} compan${s.flagged.length === 1 ? 'y' : 'ies'} (the robot skips them for good)</summary>
<table>${s.flagged
        .slice(0, 12)
        .map((f) => `<tr><td><b>${f.urgent ? '⚠️ ' : ''}${esc(f.name)}</b><br><small>${esc(f.email)}</small></td><td>${esc(f.why)}<br><small>${f.date ? esc(new Date(f.date).toLocaleDateString('fi-FI', { timeZone: 'Europe/Helsinki' })) : ''}</small></td><td><small>${esc(f.detail).slice(0, 160)}</small></td></tr>`)
        .join('')}</table>
<p style="margin:8px 0 0"><a href="/leads?k=${esc(adminKey())}&f=donotcontact" style="font-weight:700">Open them on the lead board →</a> (the Excel file has a "Do not contact" sheet with everyone)</p></details>`
    : ''
}
${
  s.sellers.length
    ? `<table><tr><th>Salesperson</th><th>Companies</th><th>Calls booked</th><th>Free trials</th><th>Clients</th></tr>${s.sellers
        .map((p) => `<tr><td><b>${esc(p.name)}</b></td><td>${p.companies}</td><td>${p.calls}</td><td>${p.trials}</td><td>${p.clients}</td></tr>`)
        .join('')}</table>`
    : '<p class="robot"><small>No salesperson has claimed a company yet.</small></p>'
}
</div>`;
}

function renderAdminPage({ month, keyStatus, startedAt, message, sales }) {
  const key = adminKey();
  const rows = listClientIds()
    .map(loadClient)
    .filter(Boolean)
    .map((c) => clientRow(c, month));
  const real = rows.filter((r) => !r.fictional && !r.client.config.draft);
  const drafts = require('./onboarding').listDrafts().filter((d) => d.status !== 'created');
  const sum = (list, f) => list.reduce((a, r) => a + r[f], 0);
  const resendOn = !!process.env.RESEND_API_KEY;
  const ownDomain = /@(?!resend\.dev)/.test(process.env.EMAIL_FROM || '');
  const k = keyStatus.result;
  const checks = [
    [k ? k.ok : null, 'AI key', k ? (k.ok ? `works (checked ${ago(keyStatus.at)})` : `NOT working: ${k.reason} ${k.status || ''}`) : 'not checked yet'],
    (() => {
      const mode = require('./email').emailMode();
      return [mode !== 'console', 'Real emails', mode === 'resend' ? 'on (Resend)' : mode === 'relay' ? 'on (project Gmail through the Apps Script relay)' : mode === 'gmail' ? `on (project Gmail ${process.env.GMAIL_USER})` : 'off: emails only appear in the log (set GMAIL_USER + GMAIL_APP_PASSWORD on Render)'];
    })(),
    [resendOn && ownDomain ? true : null, 'Own email domain', ownDomain ? process.env.EMAIL_FROM : 'not yet (later: Resend + your own domain)'],
    [!!process.env.ADMIN_EMAIL, 'Alert emails to you', process.env.ADMIN_EMAIL ? 'on' : 'off: set ADMIN_EMAIL'],
    [!!process.env.OWNER_LINK_SECRET, 'Owner link secret', process.env.OWNER_LINK_SECRET ? 'set' : 'missing: links change on restart'],
    [null, 'Server running since', `${startedAt.toLocaleString('fi-FI', { timeZone: 'Europe/Helsinki' })} (${ago(startedAt.toISOString())}). On the free plan, data is wiped at every restart.`],
    [null, 'Version', (process.env.RENDER_GIT_COMMIT || 'local').slice(0, 7)],
  ];
  const icon = (v) => (v === true ? '✅' : v === false ? '❌' : 'ℹ️');
  const base = `/admin?k=${key}`;
  const alerts = recentAlerts();

  const tableRow = (r) => {
    const c = r.client;
    const warn = r.pct >= 80 ? ' warn' : '';
    return `<tr>
<td><b>${esc(c.config.businessName)}</b>${r.fictional ? ' <span class="tag">demo</span>' : ''}${c.config.draft ? ' <span class="tag" style="background:#fff4d6;color:#8a5a00">test</span>' : ''}<br><small>${esc(c.id)} · last activity ${esc(ago(r.last))}</small></td>
<td>${r.conversations}<br><small>${r.afterHours} evening/weekend</small></td>
<td>${r.quotes}${r.failed ? `<br><small class="bad">${r.failed} email failed</small>` : ''}</td>
<td>${r.waiting ? `<b class="bad">${r.waiting}</b>` : '0'}</td>
<td class="${warn}">${r.used} / ${r.limit}<br><small>${r.pct}%</small></td>
<td>€${r.eur.toFixed(r.eur < 1 ? 3 : 2)}</td>
<td class="links"><a href="/admin/client/${esc(c.id)}?k=${esc(key)}">Edit</a><a href="/demo/${esc(c.id)}" target="_blank">Demo</a><a href="${esc(ownerLink(c))}" target="_blank">Owner page</a><a href="/bookmarklet/${esc(c.id)}" target="_blank">Magic button</a>
<form method="post" action="/admin/report/${esc(c.id)}?k=${esc(key)}&m=${esc(month)}" onsubmit="return confirm('Email the ${esc(month)} report to ${esc(c.config.businessName)} now?')"><button>Send report</button></form></td>
</tr>`;
  };

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>QuoteBot admin</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; background: #f2f4f5; color: #17212b; }
  header { background: #0b2f37; color: #fff; padding: 18px 18px; display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
  header h1 { margin: 0; font-size: 20px; }
  .month a { color: #9fe3ea; text-decoration: none; font-weight: 600; margin: 0 8px; }
  .month b { font-size: 16px; }
  main { max-width: 1100px; margin: 0 auto; padding: 16px 14px 60px; }
  .msg { background: #e8f6ee; border: 1px solid #b6e2c6; padding: 10px 14px; border-radius: 10px; margin-bottom: 14px; }
  .cards { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-bottom: 18px; }
  .card { background: #fff; border-radius: 14px; padding: 14px; border: 1px solid #e1e6e9; }
  .card b { display: block; font-size: 26px; } .card span { font-size: 12.5px; color: #5b6770; }
  h2 { font-size: 16px; margin: 22px 0 10px; }
  .box { background: #fff; border-radius: 14px; border: 1px solid #e1e6e9; overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; }
  th, td { text-align: left; padding: 10px 12px; border-top: 1px solid #eef1f3; vertical-align: top; }
  th { border-top: 0; font-size: 12px; color: #5b6770; text-transform: uppercase; letter-spacing: .4px; }
  small { color: #6b7780; } .bad { color: #c0392b; } .warn { color: #b26a00; font-weight: 600; }
  .tag { background: #eef2f3; color: #5b6770; font-size: 11px; padding: 2px 6px; border-radius: 6px; }
  .links a { display: inline-block; margin: 0 8px 4px 0; color: #0f6475; font-weight: 600; text-decoration: none; }
  .links button { margin-top: 2px; background: #fff; border: 1.5px solid #0f6475; color: #0f6475; border-radius: 8px; padding: 5px 10px; font-weight: 600; cursor: pointer; font-family: inherit; }
  .checks td:first-child { width: 28px; }
  .alert td { font-size: 13.5px; }
  .box.pad { padding: 4px 16px 14px; }
  .funnel { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; padding: 14px; }
  .step { background: #eef6f7; border-radius: 10px; padding: 10px; text-align: center; }
  .step b { display: block; font-size: 22px; } .step span { font-size: 12px; color: #4b5a63; } .step small { display: block; font-size: 11.5px; }
  .robot { padding: 0 14px 14px; font-size: 14px; line-height: 1.6; }
  @media (max-width: 760px) { .cards { grid-template-columns: repeat(2, 1fr); } .funnel { grid-template-columns: repeat(2, 1fr); } }
</style></head>
<body>
<header><h1>QuoteBot admin</h1>
<div class="month"><a href="${esc(base)}&m=${shiftMonth(month, -1)}">‹ prev</a><b>${esc(month)}</b><a href="${esc(base)}&m=${shiftMonth(month, 1)}">next ›</a></div></header>
<main>
${message ? `<div class="msg">${esc(message)}</div>` : ''}
<div class="cards">
  <div class="card"><b>${real.length}</b><span>paying clients (+${rows.length - real.length} demo)</span></div>
  <div class="card"><b>${sum(rows, 'conversations')}</b><span>conversations</span></div>
  <div class="card"><b>${sum(rows, 'quotes')}</b><span>quote requests</span></div>
  <div class="card"><b>${sum(rows, 'waiting')}</b><span>waiting for a call (all time)</span></div>
  <div class="card"><b>€${(() => { const t = sum(rows, 'eur'); return t.toFixed(t < 1 ? 3 : 2); })()}</b><span>AI cost this month</span></div>
</div>
${sales ? salesSection(sales) : ''}

<h2>New clients</h2>
<div class="box" style="padding:14px">
${drafts.length ? `<table>${drafts.map((d) => `<tr><td><b>${esc(d.form.businessName)}</b><br><small>sent ${esc(ago(d.createdAt))}</small></td><td>${d.status === 'writing' ? '⏳ AI writing info sheet' : '📝 ready to review'}</td><td class="links"><a href="/admin/draft/${esc(d.id)}?k=${esc(key)}">Review</a></td></tr>`).join('')}</table>` : '<p style="margin:0 0 10px">No new forms waiting.</p>'}
<form method="post" action="/admin/invite?k=${esc(key)}" style="margin-top:8px"><button style="background:#0f6475;color:#fff;border:0;border-radius:9px;padding:9px 14px;font-weight:700;cursor:pointer">+ Create a form link for a new client</button></form>
</div>

<h2>Clients</h2>
<div class="box"><table>
<tr><th>Client</th><th>Chats</th><th>Quotes</th><th>Waiting</th><th>Messages</th><th>AI cost</th><th></th></tr>
${rows.map(tableRow).join('\n')}
</table></div>

<h2>Sales links</h2>
<div class="box pad"><p style="margin-top:0"><a href="/leads?k=${esc(adminKey())}" style="font-weight:700">Open the lead board →</a> (statuses, salespeople, notes, ⬇ Excel download)</p>
<p>Link for your salespeople (it opens only the lead board, never this admin page):</p><div class="copy">${esc(require('./leads').boardLink())}</div>
<p>Sales guide for salespeople:</p><div class="copy">${esc(publicBaseUrl())}/myynti</div></div>

<h2>System check</h2>
<div class="box"><table class="checks">${checks.map(([v, name, text]) => `<tr><td>${icon(v)}</td><td><b>${esc(name)}</b></td><td>${esc(text)}</td></tr>`).join('')}</table></div>

<h2>Recent problems</h2>
<div class="box"><table class="alert">
${alerts.length ? alerts.map((a) => `<tr><td><small>${esc(ago(a.at))}</small></td><td><b>${esc(a.subject)}</b><br><small>${esc(a.details).replace(/\n/g, '<br>')}</small></td></tr>`).join('') : '<tr><td>No problems since the server started. 👍</td></tr>'}
</table></div>
<p><small>Bookmark this page. Do not share the link. To replace it, set ADMIN_LINK_VERSION=2 on Render.</small></p>
</main></body></html>`;
}

module.exports = { adminKey, adminKeyMatches, adminLink, renderAdminPage };

// ======================================================================
// Admin: new-client drafts and editing clients
// ======================================================================
const { loadClientRaw } = require('./clients');

// adminLinkShown: false for pages salespeople open (they must never see the admin key).
function adminShell(title, body, { adminLinkShown = true } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>${esc(title)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; background: #f2f4f5; color: #17212b; }
  header { background: #0b2f37; color: #fff; padding: 16px 18px; } header a { color: #9fe3ea; text-decoration: none; font-weight: 600; }
  main { max-width: 900px; margin: 0 auto; padding: 16px 14px 60px; }
  h1 { font-size: 22px; margin: 8px 0 14px; } h2 { font-size: 16px; margin: 22px 0 10px; }
  .box { background: #fff; border-radius: 14px; border: 1px solid #e1e6e9; padding: 18px; margin-bottom: 14px; }
  label { display: block; margin-bottom: 14px; } label > span { display: block; font-weight: 600; font-size: 14px; margin-bottom: 4px; }
  input[type=text], input[type=number], textarea, select { width: 100%; font: inherit; font-size: 15px; padding: 9px 11px; border: 1.5px solid #d4dadd; border-radius: 9px; background: #fff; }
  textarea.info { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 13.5px; min-height: 460px; }
  .row { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; }
  small { color: #66737b; font-size: 12.5px; }
  .btn { display: inline-block; background: #0f6475; color: #fff; border: 0; border-radius: 10px; padding: 11px 18px; font-size: 15px; font-weight: 700; cursor: pointer; text-decoration: none; font-family: inherit; }
  .btn.light { background: #fff; color: #0f6475; border: 1.5px solid #0f6475; }
  .btn.go { background: #1a7f37; }
  .msg { background: #e8f6ee; border: 1px solid #b6e2c6; padding: 10px 14px; border-radius: 10px; margin-bottom: 14px; }
  .err { background: #fdecea; border: 1px solid #f5c2bc; color: #8a2a20; padding: 10px 14px; border-radius: 10px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 14px; } td { padding: 7px 8px; border-top: 1px solid #eef1f3; vertical-align: top; white-space: pre-wrap; }
  td:first-child { color: #5b6770; width: 32%; white-space: normal; }
  code, .copy { background: #f2f4f5; border-radius: 8px; padding: 10px 12px; display: block; font-size: 13px; overflow-wrap: anywhere; }
  .copybar { display: flex; gap: 8px; margin: 8px 0 16px; flex-wrap: wrap; }
  .copybar button { background: #0f6475; color: #fff; border: 0; border-radius: 9px; padding: 10px 16px; font-size: 15px; font-weight: 700; cursor: pointer; font-family: inherit; }
  .copybar button.light { background: #fff; color: #0f6475; border: 1.5px solid #0f6475; }
  @media (max-width: 640px) { .row { grid-template-columns: 1fr; } }
</style></head><body><header>${adminLinkShown ? `<a href="/admin?k=${esc(adminKey())}">‹ Admin</a>` : '<span>Sales</span>'}</header><main>${body}</main>
<script>
// Adds "Copy" (and "Share" on phones) buttons under every box with class "copy".
document.querySelectorAll('.copy').forEach(function (box) {
  var bar = document.createElement('div'); bar.className = 'copybar';
  var copy = document.createElement('button'); copy.type = 'button'; copy.textContent = '📋 Copy';
  copy.onclick = function () {
    var text = box.innerText.trim();
    var done = function () { copy.textContent = '✓ Copied'; setTimeout(function () { copy.textContent = '📋 Copy'; }, 1800); };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done);
    else { var r = document.createRange(); r.selectNodeContents(box); var sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); document.execCommand('copy'); sel.removeAllRanges(); done(); }
  };
  bar.appendChild(copy);
  if (navigator.share) {
    var share = document.createElement('button'); share.type = 'button'; share.className = 'light'; share.textContent = '↗ Share';
    share.onclick = function () { navigator.share({ text: box.innerText.trim() }).catch(function () {}); };
    bar.appendChild(share);
  }
  box.after(bar);
});
</script></body></html>`;
}

// The editor used for both new drafts and existing clients.
function editorFields(config, info) {
  const c = config || {};
  const g = c.greeting || {};
  const owners = Array.isArray(c.ownerEmail) ? c.ownerEmail.join(', ') : c.ownerEmail || '';
  const t = (name, label, value, hint = '') =>
    `<label><span>${esc(label)}</span><input type="text" name="${name}" value="${esc(value)}">${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
  return `<div class="row">
${t('businessName', 'Business name', c.businessName)}
${t('ownerName', 'Owner name', c.ownerName)}
${t('ownerEmail', 'Owner email(s) for quote requests', owners, 'Several: separate with commas')}
${t('allowedDomains', 'Website(s) where the chat works', (c.allowedDomains || []).join(', '), 'e.g. virtanen.fi, www.virtanen.fi')}
${t('phone', 'Phone shown to customers', (c.contact || {}).phone)}
${t('publicEmail', 'Email shown to customers', (c.contact || {}).email)}
${t('privacyPolicyUrl', 'Privacy policy link', c.privacyPolicyUrl)}
${t('bookingLink', 'Booking link (optional)', c.bookingLink)}
<label><span>Brand colour</span><input type="text" name="brandColor" value="${esc(c.brandColor || '#0f6475')}"><small>Like #0f6475</small></label>
<label><span>Main language</span><select name="defaultLanguage">${['fi', 'sv', 'en'].map((l) => `<option${c.defaultLanguage === l ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
<label><span>Monthly message limit</span><input type="number" name="monthlyMessageLimit" value="${esc(c.monthlyMessageLimit || 2000)}"></label>
<label><span>Reminder after (hours, 0 = off)</span><input type="number" name="reminderHours" value="${esc(c.reminderHours === false ? 0 : c.reminderHours || 24)}"></label>
</div>
${t('greetingFi', 'Greeting (Finnish)', g.fi)}
${t('greetingSv', 'Greeting (Swedish)', g.sv)}
${t('greetingEn', 'Greeting (English)', g.en)}
<label><span>Info sheet (everything the bot may say)</span><textarea class="info" name="info">${esc(info)}</textarea>
<small>The bot answers ONLY from this. Check every price. Lines saying "(Ei tietoa – kysy omistajalta)" mean the client left it empty.</small></label>`;
}

// Reads the editor form back into a config (keeps settings that are not on the form).
function configFromEditor(body, base) {
  const list = (v) => String(v || '').split(/[,;\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
  const c = JSON.parse(JSON.stringify(base || {}));
  c.businessName = String(body.businessName || '').trim();
  c.ownerName = String(body.ownerName || '').trim();
  c.ownerEmail = list(body.ownerEmail);
  c.allowedDomains = list(body.allowedDomains).map((d) => d.replace(/^https?:\/\//, '').replace(/\/.*$/, ''));
  c.contact = { ...(c.contact || {}), phone: String(body.phone || '').trim(), email: String(body.publicEmail || '').trim() };
  c.privacyPolicyUrl = String(body.privacyPolicyUrl || '').trim();
  c.bookingLink = String(body.bookingLink || '').trim();
  c.brandColor = String(body.brandColor || '').trim();
  c.defaultLanguage = ['fi', 'sv', 'en'].includes(body.defaultLanguage) ? body.defaultLanguage : 'fi';
  c.monthlyMessageLimit = parseInt(body.monthlyMessageLimit, 10) || 2000;
  const rh = parseInt(body.reminderHours, 10);
  c.reminderHours = rh > 0 ? rh : false;
  c.greeting = { fi: String(body.greetingFi || '').trim(), sv: String(body.greetingSv || '').trim(), en: String(body.greetingEn || '').trim() };
  for (const k of Object.keys(c.greeting)) if (!c.greeting[k]) delete c.greeting[k];
  return c;
}

function renderInvitePage(link, days) {
  const msg = `Hei! Tässä linkki chat-avustajan tietoihin (noin 5 min). Hinnaston voi liittää suoraan verkkosivuiltanne:\n${link}`;
  return adminShell('New client form link', `<h1>New client form link</h1>
<div class="box"><h2 style="margin-top:0">Easiest: copy this message and send it (SMS, WhatsApp, email)</h2>
<div class="copy" style="white-space:pre-wrap;font-size:15px">${esc(msg)}</div>
<h2>Or only the link</h2><div class="copy" style="font-size:15px">${esc(link)}</div>
<p><small>The link works for ${days} days. When they send the form, you get an alert and it appears under "New clients" on your admin page.</small></p></div>`);
}

function renderDraftPage(draft, { problems = [] } = {}) {
  const f = draft.form;
  const { configFromAnswers } = require('./onboarding');
  const config = configFromAnswers(f);
  const key = adminKey();
  const answers = Object.entries(f)
    .filter(([, v]) => v)
    .map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`)
    .join('');
  const status =
    draft.status === 'writing'
      ? '<div class="msg">⏳ The AI is still writing the info sheet. Reload this page in a minute.</div>'
      : draft.aiWritten
        ? '<div class="msg">✅ The AI wrote the info sheet below from the answers. Check every price before creating the bot.</div>'
        : '<div class="err">The AI could not write the info sheet, so it is made directly from the answers. Tidy it up below.</div>';
  return adminShell(`Draft: ${f.businessName}`, `<h1>New client: ${esc(f.businessName)}</h1>
${problems.length ? `<div class="err"><b>Fix these:</b><br>${problems.map(esc).join('<br>')}</div>` : ''}
${draft.status === 'created' ? `<div class="msg">Bot already created: <a href="/admin/client/${esc(draft.clientId)}?k=${esc(key)}">open ${esc(draft.clientId)}</a></div>` : status}
<form method="post" action="/admin/draft/${esc(draft.id)}/create?k=${esc(key)}">
<div class="box"><h2 style="margin-top:0">1. Check the settings and the info sheet</h2>
<label><span>Client ID (used in links and the install code)</span><input type="text" name="clientId" value="${esc(draft.clientId || draft.suggestedId)}"><small>Lowercase letters, numbers and dashes</small></label>
${editorFields(config, draft.info)}</div>
<div class="box"><h2 style="margin-top:0">2. Create the bot (as a test, not live yet)</h2>
<p>You can then test-chat with it on its demo page before it goes live.</p><button class="btn">Create test bot</button></div>
</form>
<h2>The client's answers</h2><div class="box"><table>${answers}</table></div>`);
}

function renderClientEditPage(raw, { problems = [], message = '' } = {}) {
  const key = adminKey();
  const c = raw.config;
  const { ownerLink } = require('./owner');
  const live = !c.draft;
  const install = `<script src="${publicBaseUrl()}/widget.js" data-client="${raw.id}" defer></script>`;
  return adminShell(`Edit: ${c.businessName}`, `<h1>${esc(c.businessName)} ${live ? '🟢 live' : '🟡 test (not live)'}</h1>
${message ? `<div class="msg">${esc(message)}</div>` : ''}
${problems.length ? `<div class="err"><b>Not saved. Fix these:</b><br>${problems.map(esc).join('<br>')}</div>` : ''}
<div class="box">
<p><a class="btn light" href="/demo/${esc(raw.id)}" target="_blank">Test chat on demo page</a>
<a class="btn light" href="${esc(ownerLink({ id: raw.id, config: c }))}" target="_blank">Owner page</a>
<a class="btn light" href="/bookmarklet/${esc(raw.id)}" target="_blank">Magic button</a></p>
<form method="post" action="/admin/client/${esc(raw.id)}/live?k=${esc(key)}" style="margin-top:6px">
${live ? '<button class="btn light" name="live" value="0">Switch back to test</button>' : '<button class="btn go" name="live" value="1">✓ Approve: make it live</button>'}
</form>
${live ? `<h2>Send this to the client</h2><p>1. Install code for their website (instructions: docs/install-instructions.md):</p><div class="copy">${esc(install)}</div>
<p>2. Their private owner page:</p><div class="copy">${esc(ownerLink({ id: raw.id, config: c }))}</div>
<p>3. Privacy text (docs/privacy-template.md) and the data processing agreement (docs/dpa-template.md).</p>` : ''}
<p><small>Saved on: ${raw.source === 'server' ? "the server's disk (on the free plan this is wiped at restart)" : 'GitHub. Saving here makes a server copy that overrides the GitHub version.'}</small></p>
</div>
<form method="post" action="/admin/client/${esc(raw.id)}?k=${esc(key)}"><div class="box">${editorFields(c, raw.info)}
<button class="btn">Save changes</button></div></form>
<div class="box" style="border-color:#f1c4bd">
<h2 style="margin-top:0;color:#8a2a20">Remove this client</h2>
<p>When a client stops using QuoteBot. The chat stops on their website and <b>all their data is deleted</b>: quote requests, photos, chat logs, statistics and settings. This cannot be undone.</p>
<p><a class="btn light" href="/admin/client/${esc(raw.id)}/export.csv?k=${esc(key)}">⬇ First: download their quote requests (CSV, opens in Excel)</a></p>
<form method="post" action="/admin/client/${esc(raw.id)}/remove?k=${esc(key)}" onsubmit="return confirm('Delete ${esc(c.businessName)} and ALL its data?')">
<label><span>To confirm, type the client ID: <code style="display:inline;padding:2px 6px">${esc(raw.id)}</code></span><input type="text" name="confirm" autocomplete="off"></label>
<button class="btn" style="background:#c0392b">Remove client and delete all data</button></form></div>`);
}

module.exports.adminShell = adminShell;
module.exports.configFromEditor = configFromEditor;
module.exports.renderInvitePage = renderInvitePage;
module.exports.renderDraftPage = renderDraftPage;
module.exports.renderClientEditPage = renderClientEditPage;
module.exports.renderRemovedPage = (s) =>
  adminShell('Client removed', `<h1>✓ ${esc(s.name)} removed</h1><div class="box">
<p>Deleted: ${s.quotes} quote request(s), all photos, chat logs, statistics and settings on the server. The chat no longer works on their website.</p>
<p>A small record (client ID, company name, date, no personal data) is kept as proof of deletion.</p>
${s.githubFolder ? `<p><b>One more thing:</b> this client also has a folder on GitHub (<code style="display:inline;padding:2px 6px">clients/${esc(s.id)}</code>). It stays switched off, but you can delete that folder on GitHub when convenient.</p>` : ''}
<p>Tell the client their data has been deleted (the agreement promises it within 30 days).</p></div>`);
void loadClientRaw;
