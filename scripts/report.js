// Prints a month's numbers for one client, and can email the monthly report.
// Usage:  npm run report <client-id>                    (this month)
//         npm run report <client-id> 2026-10            (a chosen month)
//         npm run report <client-id> 2026-10 -- --send  (also email the report to the owner now)
// The report is also emailed automatically on the 1st of every month (see server/report.js).
require('dotenv').config({ quiet: true, override: true });
const { loadClient } = require('../server/clients');
const { readJsonLines, monthKey } = require('../server/storage');
const { monthStats, sendReport } = require('../server/report');
const { monthlyCount } = require('../server/limits');
const { costUsd, EUR_PER_USD } = require('../server/pricing');

const args = process.argv.slice(2).filter((a) => a !== '--send');
const send = process.argv.includes('--send');
const id = args[0];
const month = args[1] || monthKey();
const client = id && loadClient(id);
if (!client) {
  console.log('\nUsage: npm run report <client-id>   (example: npm run report lakeuden-puhdas)\n');
  process.exit(1);
}
if (!/^\d{4}-\d{2}$/.test(month)) {
  console.log('\nThe month must look like 2026-11\n');
  process.exit(1);
}

const s = monthStats(client, month);
const usage = readJsonLines(client.id, `usage-${month}.jsonl`);
const usd = usage.reduce((sum, u) => sum + costUsd(u), 0);
const eur = usd * EUR_PER_USD;
const failedEmails = s.quotes.filter((q) => q.email && q.email.status === 'failed').length;
const limit = client.config.monthlyMessageLimit;
const messages = monthlyCount(client.id, month);

console.log(`
${client.config.businessName} — ${month}
${'─'.repeat(52)}
Conversations:            ${s.conversations}
  of which evening/weekend: ${s.afterHours}
Quote requests caught:    ${s.quotes.length}${failedEmails ? `   ⚠️  ${failedEmails} email(s) FAILED — see data/${client.id}/quotes.json` : ''}
Average answer time:      ${s.avgAnswerSeconds == null ? '–' : s.avgAnswerSeconds.toFixed(1) + ' s'}
Customer messages used:   ${messages} / ${limit}  (${Math.round((messages / limit) * 100)}%)
Estimated AI cost (yours): €${eur.toFixed(eur < 1 ? 3 : 2)}  ($${usd.toFixed(usd < 1 ? 3 : 2)})
${'─'.repeat(52)}`);

if (send) {
  sendReport(client, month).then(({ result }) => {
    console.log(result.ok ? `\n✅ Monthly report emailed (${result.mode}).\n` : `\n❌ Email failed: ${result.error}\n`);
  });
} else {
  console.log('\nTo email this report to the owner now, add:  -- --send\n');
}
