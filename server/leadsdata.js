// The lead list (leads/leads.json), always as fresh as possible.
//
// The robots save their results on GitHub, but Render's own copy of the file only changes when the server
// is redeployed. So every 5 minutes the server fetches the current file from GitHub (needs GITHUB_TOKEN)
// and uses whichever copy is newer. Without a token (your Mac, automatic tests) the local file is used.

const fs = require('fs');
const path = require('path');

const LOCAL = process.env.LEADS_FILE || path.join(__dirname, '..', 'leads', 'leads.json');
const REPO = process.env.GITHUB_REPO || 'Odko0114/quotebot';
const API = process.env.GITHUB_API_URL || 'https://api.github.com';
let remote = null;
let lastError = null;

function readLocal() {
  try {
    return JSON.parse(fs.readFileSync(LOCAL, 'utf8'));
  } catch {
    return { companies: {} };
  }
}

async function refresh() {
  const token = (process.env.GITHUB_TOKEN || '').trim();
  if (!token || process.env.LEADS_FILE) return;
  const res = await fetch(`${API}/repos/${REPO}/contents/leads/leads.json`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github.raw+json', 'user-agent': 'quotebot' },
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`GitHub said ${res.status}`);
  const data = JSON.parse(await res.text());
  if (data && data.companies) remote = data;
  lastError = null;
}

// The newer of GitHub's copy and the deployed copy.
function readLeadsFile() {
  const local = readLocal();
  return remote && (remote.updated || '') >= (local.updated || '') ? remote : local;
}

function startRefresh() {
  if (!(process.env.GITHUB_TOKEN || '').trim() || process.env.LEADS_FILE) return;
  const go = () =>
    refresh().catch((err) => {
      lastError = err.message;
      console.error('[leads] could not fetch the fresh lead list from GitHub:', err.message);
    });
  go();
  setInterval(go, 5 * 60 * 1000).unref();
}

module.exports = { readLeadsFile, refresh, startRefresh, info: () => ({ lastError, usingGitHub: !!remote }) };
