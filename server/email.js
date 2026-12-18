// Sends emails (quote requests to owners, reminders, reports, customer confirmations, alerts).
// Which way, in this order:
//   1) RESEND_API_KEY set  -> Resend (later, with your own domain; free up to 3,000 emails/month)
//   2) EMAIL_RELAY_URL + EMAIL_RELAY_SECRET set -> a small Google Apps Script in the project Gmail
//      account sends it (free, ~100 emails/day). Needed because Render's FREE plan blocks normal
//      email sending (SMTP); the relay is a normal web request, which is allowed. See docs/email-relay.md.
//   3) GMAIL_USER + GMAIL_APP_PASSWORD set -> the project Gmail directly (works on paid Render / your Mac)
//   4) none -> the email is printed in the log instead (for testing)

const { Resend } = require('resend');
const nodemailer = require('nodemailer');

let gmail = null;
function getGmail() {
  const user = (process.env.GMAIL_USER || '').trim();
  const pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
  if (!user || !pass) return null;
  if (!gmail) gmail = { user, transport: nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 20000 }) };
  // Short timeouts: a customer must never wait minutes for the bot's answer because email is slow.
  return gmail;
}

// "Kaakelikuu Oy <x@y>" -> "Kaakelikuu Oy". Gmail always sends from its own address,
// but shows this name, so the customer sees the business's name.
function displayName(from) {
  const m = /^\s*"?([^"<]+?)"?\s*<[^>]+>\s*$/.exec(from || '');
  return m ? m[1].trim() : 'Chat-avustaja';
}

let resend = null;
function getResend() {
  if (!process.env.RESEND_API_KEY) return null;
  if (!resend) resend = new Resend(process.env.RESEND_API_KEY);
  return resend;
}

const relayOn = () => !!((process.env.EMAIL_RELAY_URL || '').trim() && (process.env.EMAIL_RELAY_SECRET || '').trim());

function emailMode() {
  return process.env.RESEND_API_KEY ? 'resend' : relayOn() ? 'relay' : getGmail() ? 'gmail' : 'console';
}

async function sendViaRelay({ to, subject, text, html, replyTo, from }) {
  try {
    const res = await fetch(process.env.EMAIL_RELAY_URL.trim(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ secret: process.env.EMAIL_RELAY_SECRET.trim(), to: [].concat(to).join(','), subject, text, html, replyTo, name: displayName(from) }),
      redirect: 'follow',
      signal: AbortSignal.timeout(25000),
    });
    const body = await res.text();
    let data = {};
    try {
      data = JSON.parse(body);
    } catch {
      return { ok: false, error: `Email relay answered something unexpected (HTTP ${res.status}). Check the Apps Script deployment.` };
    }
    return data.ok ? { ok: true, mode: 'relay' } : { ok: false, error: `Email relay: ${data.error || 'failed'}` };
  } catch (err) {
    return { ok: false, error: `Email relay: ${err.message}` };
  }
}

// Returns { ok: true, mode: 'resend' | 'gmail' | 'console' } or { ok: false, error }
async function sendEmail({ to, subject, text, html, replyTo, from }) {
  const client = getResend();
  if (!client && relayOn()) return sendViaRelay({ to, subject, text, html, replyTo, from });
  const g = !client && getGmail();
  if (g) {
    try {
      const info = await g.transport.sendMail({ from: { name: displayName(from), address: g.user }, to, subject, text, html, ...(replyTo ? { replyTo } : {}) });
      return { ok: true, mode: 'gmail', id: info.messageId };
    } catch (err) {
      return { ok: false, error: `Gmail: ${err.message}` };
    }
  }
  if (!client) {
    const line = '─'.repeat(64);
    console.log(`\n${line}\n📧 EMAIL (printed here because neither RESEND_API_KEY nor GMAIL_USER is set)`);
    if (from) console.log(`From:    ${from}`);
    console.log(`To:      ${to}`);
    if (replyTo) console.log(`Reply-To: ${replyTo}`);
    console.log(`Subject: ${subject}\n`);
    console.log(text);
    console.log(`${line}\n`);
    return { ok: true, mode: 'console' };
  }
  try {
    const { data, error } = await client.emails.send({
      from: from || process.env.EMAIL_FROM || 'QuoteBot <onboarding@resend.dev>',
      to,
      subject,
      text,
      html,
      ...(replyTo ? { replyTo } : {}),
    });
    if (error) return { ok: false, error: error.message || String(error) };
    return { ok: true, mode: 'resend', id: data && data.id };
  } catch (err) {
    return { ok: false, error: err.message };
  }
}

module.exports = { sendEmail, emailMode, displayName };
