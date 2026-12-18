// Lead statuses typed on the lead board (Call booked, Not interested, salesperson, notes).
//
// Where they are kept: the file leads/status.json in the GitHub repository, written through
// GitHub's API with GITHUB_TOKEN (set on Render). That way nothing is lost when Render's free
// plan wipes its disk, the daily robot on GitHub can read them (it never emails a company that
// a person is handling), and every change has a history.
// Without GITHUB_TOKEN (automatic tests, your Mac) they go to data/lead-status.json instead.

const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./storage');

const REPO = process.env.GITHUB_REPO || 'Odko0114/quotebot';
const API = process.env.GITHUB_API_URL || 'https://api.github.com';
const REPO_PATH = 'leads/status.json';
const LOCAL_FILE = path.join(DATA_DIR, 'lead-status.json');

// Statuses a person can choose. The robot's own steps (emailed, replied, no thanks) are shown
// automatically from leads.json when no person has chosen a status.
const STATUSES = [
  { id: 'new', label: 'New', color: '#eef1f3' },
  { id: 'emailed', label: 'Emailed', color: '#e3eefc' },
  { id: 'replied', label: 'Replied', color: '#fff4d6' },
  { id: 'call', label: 'Call booked', color: '#ffe6c7' },
  { id: 'trial', label: 'Free trial', color: '#e2f0ff' },
  { id: 'client', label: 'Client', color: '#d9f2df' },
  { id: 'notinterested', label: 'Not interested', color: '#f3e1e1' },
  { id: 'donotcontact', label: 'Do not contact', color: '#e9d6d6' },
  { id: 'blocked', label: 'Blocked us', color: '#efc9c9' },
  { id: 'failed', label: 'Email failed', color: '#f6e6c9' },
];
const STATUS_IDS = STATUSES.map((s) => s.id);

let cache = null; // { [businessId]: { status, seller, note, updatedAt, sellerSince } }
let sha = null; // GitHub's version id of the file
let lastError = null;
let saving = Promise.resolve();

const token = () => (process.env.GITHUB_TOKEN || '').trim();
const usingGitHub = () => !!token();

async function gh(method, body) {
  const res = await fetch(`${API}/repos/${REPO}/contents/${REPO_PATH}`, {
    method,
    headers: { authorization: `Bearer ${token()}`, accept: 'application/vnd.github+json', 'user-agent': 'quotebot', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function fetchFromGitHub() {
  const { status, data } = await gh('GET');
  if (status === 404) return { content: {}, sha: null };
  if (status !== 200) throw new Error(`GitHub said ${status}: ${data.message || ''}`);
  return { content: JSON.parse(Buffer.from(data.content, 'base64').toString('utf8') || '{}'), sha: data.sha };
}

// Called at startup and before showing the board the first time.
async function load() {
  if (cache) return cache;
  if (usingGitHub()) {
    try {
      const got = await fetchFromGitHub();
      cache = got.content;
      sha = got.sha;
      lastError = null;
      return cache;
    } catch (err) {
      lastError = `Could not read statuses from GitHub: ${err.message}`;
      console.error(`[leads] ${lastError}`);
    }
  }
  try {
    cache = JSON.parse(fs.readFileSync(usingGitHub() ? path.join(__dirname, '..', REPO_PATH) : LOCAL_FILE, 'utf8'));
  } catch {
    cache = {};
  }
  return cache;
}

function sorted(obj) {
  return Object.fromEntries(Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)));
}

async function writeToGitHub(changedId) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const body = {
      message: `Lead status: ${changedId} [skip ci] [skip render]`,
      content: Buffer.from(JSON.stringify(sorted(cache), null, 1) + '\n').toString('base64'),
      branch: 'main',
      ...(sha ? { sha } : {}),
    };
    const { status, data } = await gh('PUT', body);
    if (status === 200 || status === 201) {
      sha = data.content && data.content.sha;
      lastError = null;
      return;
    }
    if (status === 409 || status === 422) {
      // Someone else saved in between: take theirs, keep our change on top, try again.
      const mine = cache[changedId];
      const got = await fetchFromGitHub();
      cache = got.content;
      sha = got.sha;
      if (mine) cache[changedId] = mine;
      else delete cache[changedId];
      continue;
    }
    throw new Error(`GitHub said ${status}: ${data.message || ''}`);
  }
  throw new Error('GitHub kept saying the file changed; try again');
}

function clean(s, max) {
  return String(s ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
}

// Saves one company's status. Returns { ok } or { ok: false, error }.
async function setStatus(businessId, { status, seller, note }) {
  await load();
  if (status && !STATUS_IDS.includes(status)) return { ok: false, error: 'unknown status' };
  const old = cache[businessId] || {};
  const next = {
    status: status || old.status || 'new',
    seller: seller === undefined ? old.seller || '' : clean(seller, 60),
    note: note === undefined ? old.note || '' : clean(note, 500),
    updatedAt: new Date().toISOString(),
  };
  // When a salesperson first writes their name: needed for the 60-day commission rule.
  next.sellerSince = next.seller ? (old.seller === next.seller && old.sellerSince) || next.updatedAt : '';
  cache[businessId] = next;
  const job = saving.then(async () => {
    if (usingGitHub()) await writeToGitHub(businessId);
    else {
      fs.mkdirSync(path.dirname(LOCAL_FILE), { recursive: true });
      fs.writeFileSync(LOCAL_FILE, JSON.stringify(sorted(cache), null, 1) + '\n');
    }
  });
  saving = job.catch(() => {});
  try {
    await job;
    return { ok: true };
  } catch (err) {
    lastError = `Could not save to GitHub: ${err.message}`;
    console.error(`[leads] ${lastError}`);
    return { ok: false, error: lastError };
  }
}

function info() {
  return { usingGitHub: usingGitHub(), lastError };
}

module.exports = { STATUSES, STATUS_IDS, load, setStatus, info, REPO_PATH };
