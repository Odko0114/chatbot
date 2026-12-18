// Removing a client (when they stop using QuoteBot).
// Deletes ALL their data: quote requests, photos, chat logs, statistics, settings on the server.
// Keeps only a small record (id, company name, date) in data/removed-clients.json.

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./storage');
const { SERVER_CLIENTS_DIR, markRemoved, loadClientRaw } = require('./clients');
const { readQuotes } = require('./quotes');

// All quote requests as a CSV file (opens in Excel), to give the client their data back.
function quotesCsv(clientId) {
  const cell = (v) => {
    let s = String(v ?? '');
    if (/^[=+\-@]/.test(s)) s = `'${s}`; // stop Excel from running formulas
    return `"${s.replace(/"/g, '""').replace(/\r?\n/g, ' ')}"`;
  };
  const head = ['Päivä', 'Nimi', 'Puhelin', 'Sähköposti', 'Alue', 'Työ', 'Lisätiedot', 'Toivottu ajankohta', 'Kuvia', 'Hoidettu'];
  const rows = readQuotes(clientId).map((r) => {
    const q = r.quote;
    const when = new Date(r.createdAt).toLocaleString('fi-FI', { timeZone: 'Europe/Helsinki' });
    const done = r.handledAt ? new Date(r.handledAt).toLocaleString('fi-FI', { timeZone: 'Europe/Helsinki' }) : '';
    return [when, q.name, q.phone, q.email, q.area, q.job_type, q.job_details, q.preferred_timing, (r.photos || []).length, done].map(cell).join(';');
  });
  // Semicolons + BOM so Finnish Excel opens it correctly.
  return '﻿' + [head.map(cell).join(';'), ...rows].join('\r\n') + '\r\n';
}

// Returns a short summary of what was deleted.
function removeClient(id) {
  const raw = loadClientRaw(id);
  if (!raw) return null;
  const summary = { id, name: raw.config.businessName, quotes: readQuotes(id).length, githubFolder: raw.source === 'github' || fs.existsSync(path.join(__dirname, '..', 'clients', id)) };
  fs.rmSync(path.join(DATA_DIR, id), { recursive: true, force: true }); // quotes, photos, logs, stats
  fs.rmSync(path.join(SERVER_CLIENTS_DIR, id), { recursive: true, force: true }); // settings on the server
  // Drafts from the questionnaire that became this client
  const drafts = path.join(DATA_DIR, 'drafts');
  if (fs.existsSync(drafts)) {
    for (const f of fs.readdirSync(drafts)) {
      try {
        const d = JSON.parse(fs.readFileSync(path.join(drafts, f), 'utf8'));
        if (d.clientId === id) fs.rmSync(path.join(drafts, f), { force: true });
      } catch {}
    }
  }
  markRemoved(id, summary.name);
  console.log(`[offboarding] Client ${id} removed and its data deleted.`);
  return summary;
}

module.exports = { quotesCsv, removeClient };
