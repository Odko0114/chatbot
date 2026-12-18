// Saves things to plain files in /data/<client-id>/.
// "JSONL" means one JSON record per line, which makes adding a new record cheap
// and safe (we just add a line, we never rewrite the whole file).

const fs = require('fs');
const path = require('path');

// DATA_DIR can be changed (the automatic tests use a temporary folder).
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data');

function clientDataDir(clientId) {
  const dir = path.join(DATA_DIR, clientId);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function appendJsonLine(clientId, fileName, record) {
  const file = path.join(clientDataDir(clientId), fileName);
  fs.appendFileSync(file, JSON.stringify(record) + '\n', 'utf8');
}

function readJsonLines(clientId, fileName) {
  const file = path.join(DATA_DIR, clientId, fileName);
  if (!fs.existsSync(file)) return [];
  return fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null; // skip a damaged line instead of crashing
      }
    })
    .filter(Boolean);
}

// "2026-11" style month key, in Finnish time.
function monthKey(date = new Date()) {
  return date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Helsinki' }).slice(0, 7);
}

// "2026-11-08" style day key, in Finnish time.
function dayKey(date = new Date()) {
  return date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Helsinki' });
}

// One line per AI call: how many tokens were used. The report script adds these up.
function logUsage(clientId, record) {
  appendJsonLine(clientId, `usage-${monthKey()}.jsonl`, { ts: new Date().toISOString(), ...record });
}

// Chat logs go in one file per day, so deleting logs older than 30 days is easy.
function logChat(clientId, record) {
  appendJsonLine(clientId, `chats-${dayKey()}.jsonl`, { ts: new Date().toISOString(), ...record });
}

// One line per answered customer message, for the monthly report: when, how fast,
// and whether a quote was sent. No personal data, so it is kept (not deleted after 30 days).
function logStat(clientId, record) {
  appendJsonLine(clientId, `stats-${monthKey()}.jsonl`, { ts: new Date().toISOString(), ...record });
}

module.exports = { DATA_DIR, clientDataDir, appendJsonLine, readJsonLines, logUsage, logChat, logStat, monthKey, dayKey };
