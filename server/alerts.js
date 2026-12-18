// Alert emails to YOU (the person running QuoteBot), so you hear about problems
// before your clients do. Set ADMIN_EMAIL in .env / Render to turn them on;
// without it, alerts are only printed in the server log.
//
// To avoid a flood of emails, the same alert (same type + same client) is sent
// at most once every few hours.

const { sendEmail } = require('./email');

const lastSent = new Map(); // "type:client" -> time
const recent = []; // last 50 problems, shown on the admin page (also the ones not emailed again)

const QUIET_HOURS = {
  'quote-email-failed': 0, // always send: a lost customer is serious
  'ai-key': 6,
  'ai-error': 3,
  'limit-80': 24 * 20, // once per month in practice
  'limit-100': 24 * 20,
  'report-failed': 12,
  'new-client': 0,
  'outreach-trigger': 12,
};

async function alert(type, clientId, subject, details) {
  recent.unshift({ at: new Date().toISOString(), type, clientId: clientId || null, subject, details });
  recent.length = Math.min(recent.length, 50);
  const key = `${type}:${clientId || '-'}`;
  const quietMs = (QUIET_HOURS[type] ?? 6) * 60 * 60 * 1000;
  const prev = lastSent.get(key);
  if (prev && Date.now() - prev < quietMs) return { skipped: true };
  lastSent.set(key, Date.now());

  const fullSubject = `⚠️ QuoteBot: ${subject}`;
  console.warn(`[alert] ${fullSubject}`);
  const to = process.env.ADMIN_EMAIL;
  if (!to) return { ok: true, mode: 'log-only' };

  const text = [
    subject,
    '',
    details,
    '',
    `Client: ${clientId || '(all clients)'}`,
    `Time: ${new Date().toLocaleString('fi-FI', { timeZone: 'Europe/Helsinki' })}`,
    '',
    '— QuoteBot alert. You get this because ADMIN_EMAIL is set on the server.',
  ].join('\n');
  try {
    return await sendEmail({ to, subject: fullSubject, text });
  } catch (err) {
    console.error('[alert] could not send alert email:', err.message);
    return { ok: false };
  }
}

function recentAlerts() {
  return recent.slice();
}

module.exports = { alert, recentAlerts };
