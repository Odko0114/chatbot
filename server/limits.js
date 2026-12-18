// Safety and cost limits.
// - Rate limits: stop one visitor (or a robot) from sending hundreds of messages.
// - Conversation limit: max 30 customer messages per conversation.
// - Monthly limit: each client's "monthlyMessageLimit" from config.json.
//
// Rate-limit counters live in memory (they reset if the server restarts, which is fine).
// The monthly counter is saved to a file, so it survives restarts.

const fs = require('fs');
const path = require('path');
const { clientDataDir, monthKey } = require('./storage');
const { alert } = require('./alerts');

const RULES = {
  perIpMinute: { limit: 10, windowMs: 60 * 1000 },
  perIpHour: { limit: 60, windowMs: 60 * 60 * 1000 },
  perClientMinute: { limit: 60, windowMs: 60 * 1000 },
};
const MAX_USER_MESSAGES_PER_CONVERSATION = 30;

// key -> list of timestamps
const hits = new Map();

function tooMany(key, rule) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < rule.windowMs);
  if (list.length >= rule.limit) {
    hits.set(key, list);
    return true;
  }
  list.push(now);
  hits.set(key, list);
  return false;
}

// Returns null if OK, or a reason string if the visitor must wait.
function checkRate(clientId, ip) {
  // Your own computer (testing) is not limited.
  if (ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1') return null;
  if (tooMany(`ipm:${ip}`, RULES.perIpMinute)) return 'ip-minute';
  if (tooMany(`iph:${ip}`, RULES.perIpHour)) return 'ip-hour';
  if (tooMany(`cm:${clientId}`, RULES.perClientMinute)) return 'client-minute';
  return null;
}

// Counts customer messages per conversation (on the server, so a visitor can't
// get around the limit by clearing their browser's copy of the conversation).
const conversationCounts = new Map(); // conversationId -> { count, last }
function conversationFull(conversationId) {
  const entry = conversationCounts.get(conversationId) || { count: 0, last: 0 };
  if (entry.count >= MAX_USER_MESSAGES_PER_CONVERSATION) return true;
  entry.count += 1;
  entry.last = Date.now();
  conversationCounts.set(conversationId, entry);
  return false;
}

// ---------- monthly message counter (saved to data/<client>/messages-YYYY-MM.json) ----------
function monthFile(clientId, month = monthKey()) {
  return path.join(clientDataDir(clientId), `messages-${month}.json`);
}

function monthlyCount(clientId, month = monthKey()) {
  try {
    return JSON.parse(fs.readFileSync(monthFile(clientId, month), 'utf8')).count || 0;
  } catch {
    return 0;
  }
}

// Returns { allowed, count, limit }. Adds 1 to the counter when allowed.
function useMonthlyMessage(client) {
  const limit = client.config.monthlyMessageLimit;
  const count = monthlyCount(client.id);
  if (count >= limit) return { allowed: false, count, limit };
  const next = count + 1;
  const file = monthFile(client.id);
  fs.writeFileSync(`${file}.tmp`, JSON.stringify({ count: next, updatedAt: new Date().toISOString() }));
  fs.renameSync(`${file}.tmp`, file);
  if (next === Math.floor(limit * 0.8)) {
    console.warn(`[limit] ${client.id} has used 80% of its monthly messages (${next}/${limit}).`);
    alert('limit-80', client.id, `${client.config.businessName} has used 80% of its monthly messages`, `${next} of ${limit} customer messages used this month.\nConsider raising monthlyMessageLimit in clients/${client.id}/config.json, or talk to the client about a bigger plan.`);
  }
  if (next === limit) {
    console.warn(`[limit] ${client.id} has reached its monthly limit (${limit}). The chat now shows the contact message.`);
    alert('limit-100', client.id, `${client.config.businessName} reached its monthly limit: chat is OFF`, `All ${limit} customer messages for this month are used. Customers now only see "contact us directly".\nRaise monthlyMessageLimit in clients/${client.id}/config.json to turn the chat back on.`);
  }
  return { allowed: true, count: next, limit };
}

// Forget old in-memory entries every 10 minutes, so memory doesn't grow forever.
setInterval(() => {
  const now = Date.now();
  for (const [key, list] of hits) {
    const fresh = list.filter((t) => now - t < RULES.perIpHour.windowMs);
    if (fresh.length) hits.set(key, fresh);
    else hits.delete(key);
  }
  for (const [id, entry] of conversationCounts) {
    if (now - entry.last > 24 * 60 * 60 * 1000) conversationCounts.delete(id);
  }
}, 10 * 60 * 1000).unref();

module.exports = { checkRate, conversationFull, useMonthlyMessage, monthlyCount, MAX_USER_MESSAGES_PER_CONVERSATION };
