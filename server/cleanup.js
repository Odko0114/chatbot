// GDPR cleanup: deletes chat logs older than 30 days, for every client.
// Runs when the server starts and then every 6 hours.
// Quote requests (quotes.json) are NOT deleted. They are kept until you delete them.
// Usage files (token counts) contain no personal data, so they are kept for the reports.

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./storage');

const KEEP_DAYS = 30;

function cleanOldChatLogs() {
  if (!fs.existsSync(DATA_DIR)) return 0;
  const cutoff = new Date(Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  let deleted = 0;
  for (const clientDir of fs.readdirSync(DATA_DIR, { withFileTypes: true })) {
    if (!clientDir.isDirectory()) continue;
    const dir = path.join(DATA_DIR, clientDir.name);
    for (const file of fs.readdirSync(dir)) {
      const m = file.match(/^chats-(\d{4}-\d{2}-\d{2})\.jsonl$/);
      if (m && m[1] < cutoff) {
        fs.unlinkSync(path.join(dir, file));
        deleted++;
      }
    }
  }
  // Photos that never became part of a quote request: delete after 30 days.
  const cutoffMs = Date.now() - KEEP_DAYS * 24 * 60 * 60 * 1000;
  for (const clientDir of fs.readdirSync(DATA_DIR, { withFileTypes: true })) {
    if (!clientDir.isDirectory()) continue;
    const photosRoot = path.join(DATA_DIR, clientDir.name, 'photos');
    if (!fs.existsSync(photosRoot)) continue;
    let kept = new Set();
    try {
      const quotes = JSON.parse(fs.readFileSync(path.join(DATA_DIR, clientDir.name, 'quotes.json'), 'utf8'));
      kept = new Set(quotes.filter((q) => (q.photos || []).length).map((q) => q.conversationId));
    } catch {}
    for (const conv of fs.readdirSync(photosRoot)) {
      const dir = path.join(photosRoot, conv);
      if (!kept.has(conv) && fs.statSync(dir).mtimeMs < cutoffMs) {
        fs.rmSync(dir, { recursive: true, force: true });
        deleted++;
      }
    }
  }
  if (deleted) console.log(`[cleanup] Deleted ${deleted} old chat log file(s) / unused photo folder(s) older than ${KEEP_DAYS} days.`);
  return deleted;
}

function startCleanupSchedule() {
  try {
    cleanOldChatLogs();
  } catch (err) {
    console.error('[cleanup] failed:', err.message);
  }
  setInterval(() => {
    try {
      cleanOldChatLogs();
    } catch (err) {
      console.error('[cleanup] failed:', err.message);
    }
  }, 6 * 60 * 60 * 1000).unref();
}

module.exports = { cleanOldChatLogs, startCleanupSchedule, KEEP_DAYS };
