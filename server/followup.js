// Reminders: if a quote request has not been marked "handled" after 24 hours
// (or the client's "reminderHours"), every owner email gets one reminder.
// Runs every 30 minutes. Each request gets at most one reminder, and requests
// older than 7 days are left alone.

const { listClientIds, loadClient } = require('./clients');
const { readQuotes, buildEmail, ownerRecipient, updateQuote } = require('./quotes');
const { sendEmail } = require('./email');

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

async function sendDueReminders(now = new Date()) {
  let sent = 0;
  for (const id of listClientIds()) {
    const client = loadClient(id);
    if (!client || client.config.reminderHours === false) continue;
    const waitMs = (Number(client.config.reminderHours) || 24) * 60 * 60 * 1000;
    for (const record of readQuotes(id)) {
      const age = now - new Date(record.createdAt);
      if (!record.handleToken || record.handledAt || record.reminderSentAt) continue;
      if (age < waitMs || age > MAX_AGE_MS) continue;
      const email = buildEmail(client, record, { reminder: true });
      const result = await sendEmail({
        to: ownerRecipient(client),
        subject: email.subject,
        text: email.text,
        html: email.html,
        replyTo: record.quote.email || undefined,
      });
      if (result.ok) {
        await updateQuote(id, record.id, { reminderSentAt: now.toISOString() });
        console.log(`[reminder] ${id}: reminder sent for ${record.quote.name}`);
        sent++;
      } else {
        console.error(`[reminder] ${id}: reminder failed: ${result.error} (will retry)`);
      }
    }
  }
  return sent;
}

function startReminderSchedule() {
  const run = () => sendDueReminders().catch((err) => console.error('[reminder] failed:', err.message));
  run();
  setInterval(run, 30 * 60 * 1000).unref();
}

module.exports = { sendDueReminders, startReminderSchedule };
