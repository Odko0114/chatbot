// Loads each business ("client") from its folder in /clients.
// Adding a new business = adding a new folder. No code changes needed.
//
// Files are read fresh from disk on each request (they are tiny), so if you
// edit a client's config.json or info.md you don't need to restart the server.

const fs = require('fs');
const path = require('path');

const CLIENTS_DIR = path.join(__dirname, '..', 'clients');
// Clients added or edited on the admin page are saved here, on the server's disk.
// A client here wins over a folder with the same name in /clients (so edits work for every client).
// On Render's free plan this folder is wiped at every restart; the paid plan's disk keeps it.
const { DATA_DIR } = require('./storage');
const SERVER_CLIENTS_DIR = path.join(DATA_DIR, 'clients');

// Client IDs may only contain lowercase letters, numbers and dashes.
// This stops anyone from using tricks like "../" to read other files.
const CLIENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]{1,49}$/;

const REQUIRED_FIELDS = [
  'businessName',
  'ownerEmail',
  'brandColor',
  'allowedDomains',
  'defaultLanguage',
  'greeting',
  'privacyPolicyUrl',
  'monthlyMessageLimit',
  'contact',
];

function isValidClientId(id) {
  return typeof id === 'string' && CLIENT_ID_PATTERN.test(id);
}

// Checks a config for missing or wrong fields. Returns a list of problems
// (an empty list means everything is OK).
function validateConfig(config) {
  const problems = [];
  for (const field of REQUIRED_FIELDS) {
    if (config[field] === undefined || config[field] === null || config[field] === '') {
      problems.push(`missing "${field}"`);
    }
  }
  if (config.ownerEmail) {
    const list = Array.isArray(config.ownerEmail) ? config.ownerEmail : [config.ownerEmail];
    if (!list.length || list.some((e) => typeof e !== 'string' || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))) {
      problems.push('"ownerEmail" must be an email address, or a list like ["owner@firma.fi", "worker@firma.fi"]');
    }
  }
  if (config.reminderHours !== undefined && config.reminderHours !== false && !(Number(config.reminderHours) >= 1)) {
    problems.push('"reminderHours" must be a number of hours (e.g. 24), or false to turn reminders off');
  }
  if (config.brandColor && !/^#[0-9a-fA-F]{6}$/.test(config.brandColor)) {
    problems.push('"brandColor" must look like #1a7f5a');
  }
  if (config.allowedDomains && !Array.isArray(config.allowedDomains)) {
    problems.push('"allowedDomains" must be a list, like ["example.fi", "www.example.fi"]');
  }
  if (config.defaultLanguage && !['fi', 'en', 'sv'].includes(config.defaultLanguage)) {
    problems.push('"defaultLanguage" must be "fi", "sv" or "en"');
  }
  if (config.greeting && (typeof config.greeting !== 'object' || !config.greeting[config.defaultLanguage || 'fi'])) {
    problems.push('"greeting" needs a text in the defaultLanguage, e.g. { "fi": "...", "sv": "...", "en": "..." }');
  }
  if (config.monthlyMessageLimit !== undefined && !(Number.isInteger(config.monthlyMessageLimit) && config.monthlyMessageLimit > 0)) {
    problems.push('"monthlyMessageLimit" must be a whole number above 0');
  }
  if (config.contact && (typeof config.contact !== 'object' || (!config.contact.phone && !config.contact.email))) {
    problems.push('"contact" needs a "phone" and/or "email"');
  }
  return problems;
}

// Loads one client. Returns { id, config, info } or null if it doesn't exist / is broken.
// Clients removed on the admin page. Kept as a small record (id, name, date: no personal data),
// which is also your proof that the data was deleted.
const REMOVED_FILE = path.join(DATA_DIR, 'removed-clients.json');
function removedList() {
  try {
    return JSON.parse(fs.readFileSync(REMOVED_FILE, 'utf8'));
  } catch {
    return [];
  }
}
function isRemoved(id) {
  return removedList().some((r) => r.id === id && !r.restoredAt);
}
function markRemoved(id, name) {
  const list = removedList();
  list.push({ id, name, removedAt: new Date().toISOString() });
  fs.mkdirSync(path.dirname(REMOVED_FILE), { recursive: true });
  fs.writeFileSync(REMOVED_FILE, JSON.stringify(list, null, 2));
}
function unmarkRemoved(id) {
  const list = removedList();
  let changed = false;
  for (const r of list) if (r.id === id && !r.restoredAt) { r.restoredAt = new Date().toISOString(); changed = true; }
  if (changed) fs.writeFileSync(REMOVED_FILE, JSON.stringify(list, null, 2));
}

function clientDir(id) {
  const onServer = path.join(SERVER_CLIENTS_DIR, id);
  if (fs.existsSync(path.join(onServer, 'config.json'))) return { dir: onServer, source: 'server' };
  return { dir: path.join(CLIENTS_DIR, id), source: 'github' };
}

function loadClient(id) {
  if (!isValidClientId(id) || isRemoved(id)) return null;
  const { dir, source } = clientDir(id);
  const configPath = path.join(dir, 'config.json');
  const infoPath = path.join(dir, 'info.md');
  if (!fs.existsSync(configPath) || !fs.existsSync(infoPath)) return null;

  let config;
  try {
    config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  } catch (err) {
    console.error(`[clients] ${id}/config.json is not valid JSON: ${err.message}`);
    return null;
  }
  const problems = validateConfig(config);
  if (problems.length) {
    console.error(`[clients] ${id}/config.json has problems: ${problems.join('; ')}`);
    return null;
  }
  const info = fs.readFileSync(infoPath, 'utf8');
  return { id, config, info, dir, source };
}

// Reads a client even if its config has problems (for the admin edit page).
function loadClientRaw(id) {
  if (!isValidClientId(id) || isRemoved(id)) return null;
  const { dir, source } = clientDir(id);
  try {
    return {
      id,
      dir,
      source,
      config: JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')),
      info: fs.existsSync(path.join(dir, 'info.md')) ? fs.readFileSync(path.join(dir, 'info.md'), 'utf8') : '',
    };
  } catch {
    return null;
  }
}

// Saves a client to the server's disk (admin page). Returns a list of problems (empty = saved).
function saveClient(id, config, info) {
  if (!isValidClientId(id)) return ['bad client id'];
  const problems = validateConfig(config);
  if (!String(info || '').trim()) problems.push('info.md is empty');
  if (problems.length) return problems;
  unmarkRemoved(id); // the same id can be used again for a new client
  const dir = path.join(SERVER_CLIENTS_DIR, id);
  fs.mkdirSync(dir, { recursive: true });
  // Pictures from the GitHub folder (logo, photos) are kept available.
  const githubDir = path.join(CLIENTS_DIR, id);
  if (fs.existsSync(githubDir)) {
    for (const f of fs.readdirSync(githubDir)) {
      if (/\.(jpe?g|png|webp)$/i.test(f) && !fs.existsSync(path.join(dir, f))) fs.copyFileSync(path.join(githubDir, f), path.join(dir, f));
    }
  }
  fs.writeFileSync(path.join(dir, 'config.json.tmp'), JSON.stringify(config, null, 2) + '\n');
  fs.renameSync(path.join(dir, 'config.json.tmp'), path.join(dir, 'config.json'));
  fs.writeFileSync(path.join(dir, 'info.md'), String(info).replace(/\r\n/g, '\n'));
  return [];
}

// Lists all client folder names (skips "_template" and hidden folders).
function listClientIds() {
  const ids = new Set();
  for (const root of [CLIENTS_DIR, SERVER_CLIENTS_DIR]) {
    if (!fs.existsSync(root)) continue;
    for (const d of fs.readdirSync(root, { withFileTypes: true })) {
      if (d.isDirectory() && isValidClientId(d.name)) ids.add(d.name);
    }
  }
  return [...ids].filter((id) => !isRemoved(id)).sort();
}

// The parts of the config that are safe to show to website visitors.
// (We never send the owner's email address or limits to the browser.)
function publicConfig(client) {
  const c = client.config;
  return {
    clientId: client.id,
    businessName: c.businessName,
    brandColor: c.brandColor,
    defaultLanguage: c.defaultLanguage,
    greeting: c.greeting,
    privacyPolicyUrl: c.privacyPolicyUrl,
    bookingLink: c.bookingLink || null,
    contact: c.contact,
    photos: c.photos !== false, // customers can attach photos unless "photos": false
    quickReplies: c.quickReplies || null, // optional: { "fi": ["...", "..."], "en": [...] }
  };
}

module.exports = { removedList, markRemoved, isRemoved, loadClient, loadClientRaw, saveClient, listClientIds, validateConfig, isValidClientId, publicConfig, CLIENTS_DIR, SERVER_CLIENTS_DIR };
