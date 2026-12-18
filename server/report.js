// Monthly report: last month's numbers for one client, as a clean Finnish email.
// Sent automatically to every client on the 1st of each month (Finnish time),
// and can be sent by hand with:  npm run report <client-id> -- --send
//
// Numbers in the report:
//  - conversations (how many customers chatted)
//  - quote requests caught (with name, job and date)
//  - conversations outside office hours (evenings, nights, weekends)
//  - average answer time

const fs = require('fs');
const path = require('path');
const { readJsonLines, monthKey, DATA_DIR } = require('./storage');
const { readQuotes, ownerRecipient } = require('./quotes');
const { sendEmail } = require('./email');
const { listClientIds, loadClient } = require('./clients');
const { alert } = require('./alerts');

const TZ = 'Europe/Helsinki';

// Office hours: Monday–Friday 8–16. Anything else counts as "evening or weekend".
function isOutsideOfficeHours(date) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, weekday: 'short', hour: 'numeric', hour12: false }).formatToParts(date);
  const weekday = parts.find((p) => p.type === 'weekday').value;
  const hour = Number(parts.find((p) => p.type === 'hour').value) % 24;
  return weekday === 'Sat' || weekday === 'Sun' || hour < 8 || hour >= 16;
}

function previousMonth(date = new Date()) {
  const [y, m] = monthKey(date).split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 2, 15));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

function monthNameFi(month) {
  const [y, m] = month.split('-').map(Number);
  const name = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('fi-FI', { month: 'long', timeZone: 'UTC' });
  return { name, title: `${name.charAt(0).toUpperCase()}${name.slice(1)} ${y}` };
}

// All numbers for one client and one month ("2026-11").
function monthStats(client, month) {
  const stats = readJsonLines(client.id, `stats-${month}.jsonl`);
  const usage = readJsonLines(client.id, `usage-${month}.jsonl`);

  // First moment of each conversation.
  const firstSeen = new Map();
  for (const row of [...stats, ...usage]) {
    if (!row.conversationId) continue;
    const t = new Date(row.ts);
    if (!firstSeen.has(row.conversationId) || t < firstSeen.get(row.conversationId)) firstSeen.set(row.conversationId, t);
  }
  const conversations = firstSeen.size;
  const afterHours = [...firstSeen.values()].filter(isOutsideOfficeHours).length;
  const times = stats.map((s) => s.ms).filter((ms) => Number.isFinite(ms) && ms > 0);
  const avgAnswerSeconds = times.length ? times.reduce((a, b) => a + b, 0) / times.length / 1000 : null;
  const quotes = readQuotes(client.id).filter((q) => monthKey(new Date(q.createdAt)) === month);

  const handled = quotes.filter((q) => q.handledAt).length;
  return { month, conversations, afterHours, avgAnswerSeconds, messages: stats.length, quotes, handled };
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function buildReportEmail(client, s) {
  const { name, title } = monthNameFi(s.month);
  const brand = client.config.brandColor;
  const answer = s.avgAnswerSeconds == null ? '–' : `${Math.max(1, Math.round(s.avgAnswerSeconds))} s`;
  const subject = `Kuukausiraportti ${name}: ${s.quotes.length} tarjouspyyntöä – ${client.config.businessName}`;
  const quoteLines = s.quotes.map((q) => {
    const d = new Date(q.createdAt).toLocaleDateString('fi-FI', { timeZone: TZ, day: 'numeric', month: 'numeric' });
    return { d, who: q.quote.name, what: q.quote.job_type, where: q.quote.area };
  });
  const summary =
    s.afterHours > 0
      ? `Chat-avustaja palveli ${s.afterHours} asiakasta iltaisin tai viikonloppuisin, silloin kun et itse ehtinyt vastata.`
      : 'Chat-avustaja vastasi asiakkaillesi heti, joka kerta.';

  const text = [
    `${client.config.businessName} – kuukausiraportti, ${title}`,
    '',
    `Keskustelut: ${s.conversations}`,
    `Tarjouspyynnöt: ${s.quotes.length}`,
    `Iltaisin ja viikonloppuisin: ${s.afterHours}`,
    `Keskimääräinen vastausaika: ${answer}`,
    ...(s.quotes.length ? [`Merkitty hoidetuksi: ${s.handled || 0} / ${s.quotes.length}`] : []),
    '',
    summary,
    ...(quoteLines.length ? ['', 'Tarjouspyynnöt:', ...quoteLines.map((q) => `- ${q.d} ${q.who} – ${q.what} (${q.where})`)] : []),
    '',
    `Kaikki tarjouspyynnöt: ${require('./owner').ownerLink(client)}`,
    '',
    'Kysyttävää? Vastaa tähän viestiin.',
  ].join('\n');

  const box = (value, label) =>
    `<td style="width:33%;padding:6px"><div style="background:#f4f7f8;border-radius:12px;padding:16px 10px;text-align:center"><div style="font-size:30px;font-weight:bold;color:${esc(brand)}">${esc(value)}</div><div style="font-size:13px;color:#52606d;margin-top:4px">${esc(label)}</div></div></td>`;

  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f5f7;font-family:Arial,Helvetica,sans-serif;color:#1f2328">
<div style="max-width:560px;margin:0 auto;background:#fff;border-radius:12px;overflow:hidden;border:1px solid #e3e6ea">
  <div style="background:${esc(brand)};color:#fff;padding:20px 22px">
    <div style="font-size:13px;opacity:.9">Kuukausiraportti · ${esc(client.config.businessName)}</div>
    <div style="font-size:24px;font-weight:bold;margin-top:4px">${esc(title)}</div>
  </div>
  <div style="padding:16px 16px 6px">
    <table style="width:100%;border-collapse:collapse"><tr>
      ${box(s.conversations, 'keskustelua')}${box(s.quotes.length, 'tarjouspyyntöä')}${box(s.afterHours, 'iltaisin & viikonloppuisin')}
    </tr></table>
    <p style="margin:14px 8px 4px;font-size:15px;line-height:1.5">${esc(summary)}</p>
    <p style="margin:0 8px 8px;font-size:14px;color:#52606d">Keskimääräinen vastausaika: <b style="color:#1f2328">${esc(answer)}</b>${s.quotes.length ? ` · Merkitty hoidetuksi: <b style="color:#1f2328">${s.handled || 0} / ${s.quotes.length}</b>` : ''}</p>
  </div>
  ${
    quoteLines.length
      ? `<div style="padding:4px 22px 18px"><div style="font-size:14px;font-weight:bold;margin:8px 0">Tarjouspyynnöt</div>
    <table style="width:100%;border-collapse:collapse;font-size:14px">${quoteLines
      .map((q) => `<tr><td style="width:52px;padding:7px 10px 7px 0;color:#6b7580;border-top:1px solid #eef0f2;white-space:nowrap">${esc(q.d)}</td><td style="padding:7px 0;border-top:1px solid #eef0f2"><b>${esc(q.who)}</b> – ${esc(q.what)}<br><span style="color:#6b7580">${esc(q.where)}</span></td></tr>`)
      .join('')}</table></div>`
      : ''
  }
</div>
<p style="text-align:center;font-size:14px;margin:16px 0 6px"><a href="${esc(require('./owner').ownerLink(client))}" style="color:${esc(brand)};font-weight:bold">Avaa kaikki tarjouspyynnöt →</a></p>
<p style="text-align:center;font-size:12px;color:#8a949e">Kysyttävää raportista? Vastaa tähän viestiin.</p>
</body></html>`;

  return { subject, text, html };
}

async function sendReport(client, month) {
  const stats = monthStats(client, month);
  const email = buildReportEmail(client, stats);
  const result = await sendEmail({ to: ownerRecipient(client), subject: email.subject, text: email.text, html: email.html });
  return { stats, result };
}

// Sends last month's report to every client once. Runs at startup and every hour;
// only acts on days 1–3 of the month (so a sleeping server can still catch up).
async function sendDueReports(now = new Date()) {
  const day = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, day: 'numeric' }).format(now));
  if (day > 3) return;
  const month = previousMonth(now);
  for (const id of listClientIds()) {
    const client = loadClient(id);
    if (!client || client.config.monthlyReport === false || client.config.draft) continue;
    const marker = path.join(DATA_DIR, id, `report-sent-${month}.json`);
    if (fs.existsSync(marker)) continue;
    const stats = monthStats(client, month);
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    if (stats.conversations === 0 && stats.quotes.length === 0) {
      fs.writeFileSync(marker, JSON.stringify({ skipped: 'no activity', at: now.toISOString() }));
      continue;
    }
    const { result } = await sendReport(client, month);
    if (result.ok) {
      fs.writeFileSync(marker, JSON.stringify({ sentAt: now.toISOString(), mode: result.mode }));
      console.log(`[report] ${id}: monthly report for ${month} sent`);
    } else {
      console.error(`[report] ${id}: monthly report FAILED: ${result.error} (will retry in an hour)`);
      alert('report-failed', id, `Monthly report for ${client.config.businessName} could not be sent`, `Error: ${result.error}\nThe server retries every hour until the 3rd of the month.`);
    }
  }
}

function startReportSchedule() {
  const run = () => sendDueReports().catch((err) => console.error('[report] failed:', err.message));
  run();
  setInterval(run, 60 * 60 * 1000).unref();
}

module.exports = { monthStats, buildReportEmail, sendReport, sendDueReports, startReportSchedule, previousMonth, isOutsideOfficeHours };
