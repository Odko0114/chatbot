// New-client questionnaire.
// 1. You create a private invite link on the admin page and send it to a new client.
// 2. They fill in the form (/aloitus/<token>): company details, area, hours, prices...
// 3. A draft is saved; the AI writes their info sheet (info.md) from what they wrote.
// 4. You review, test and approve it on the admin page.
//
// Drafts are saved in data/drafts/<id>.json.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./storage');
const { linkSecret } = require('./owner');
const { listClientIds, isValidClientId } = require('./clients');

const DRAFTS_DIR = path.join(DATA_DIR, 'drafts');
const INVITE_DAYS = 30;

// ---------- invite links ----------
function sign(payload) {
  return crypto.createHmac('sha256', linkSecret()).update(`invite:${payload}`).digest('base64url').slice(0, 24);
}
function createInviteToken() {
  const expires = Math.floor(Date.now() / 86400000) + INVITE_DAYS; // in days
  const payload = `${expires}.${crypto.randomBytes(6).toString('base64url')}`;
  return `${payload}.${sign(payload)}`;
}
function inviteValid(token) {
  const m = /^(\d+)\.([A-Za-z0-9_-]{8})\.([A-Za-z0-9_-]{24})$/.exec(String(token || ''));
  if (!m) return false;
  const payload = `${m[1]}.${m[2]}`;
  const good = sign(payload);
  if (!crypto.timingSafeEqual(Buffer.from(good), Buffer.from(m[3]))) return false;
  return Number(m[1]) >= Math.floor(Date.now() / 86400000);
}

// ---------- the form ----------
// name, label, type, max length, required, hint, section (1 = company, 2 = work, 3 = optional extras), placeholder
const FIELDS = [
  ['businessName', 'Yrityksen nimi', 'text', 100, true, '', 1, 'Esim. Maalaus Virtanen Oy'],
  ['ownerName', 'Yhteyshenkilö', 'text', 100, true, '', 1, 'Etunimi ja sukunimi'],
  ['ownerEmail', 'Sähköposti, johon tarjouspyynnöt tulevat', 'text', 300, true, 'Useampi osoite: erota pilkulla', 1, 'nimi@yritys.fi'],
  ['phone', 'Puhelinnumero', 'text', 40, true, 'Chat antaa tämän asiakkaalle, jos se ei osaa auttaa', 1, '040 123 4567'],
  ['website', 'Verkkosivujenne osoite', 'text', 200, true, '', 1, 'www.yrityksenne.fi'],
  ['services', 'Palvelut ja hinnat', 'textarea', 8000, true, 'Liitä hinnasto tai kirjoita vapaasti. Siistimme tekstin puolestanne.', 2,
    'Esim.\nUlkomaalaus omakotitaloon alkaen 4 900 €\nSisämaalaus 38 €/h\nIlmainen arviokäynti'],
  ['area', 'Millä alueella teette töitä?', 'textarea', 1000, true, '', 2, 'Esim. Seinäjoki ja 50 km säteellä, muualle matkakulut'],
  ['hours', 'Työajat', 'textarea', 600, false, '', 3, 'Esim. ma–pe 7–17'],
  ['process', 'Miten tarjous ja työ etenevät?', 'textarea', 2000, false, '', 3, 'Esim. arviokäynti viikon sisällä, aloitus noin kuukauden päästä, lasku 14 pv'],
  ['faq', 'Mitä asiakkaat kysyvät usein?', 'textarea', 4000, false, 'Kirjoita kysymys ja vastaus', 3, ''],
  ['notDone', 'Mitä ette tee?', 'textarea', 1000, false, '', 3, 'Esim. tapetointia emme tee'],
  ['publicEmail', 'Sähköposti asiakkaille (jos eri kuin yllä)', 'text', 120, false, '', 3, ''],
  ['address', 'Osoite', 'text', 200, false, '', 3, ''],
  ['businessId', 'Y-tunnus', 'text', 20, false, '', 3, ''],
  ['bookingLink', 'Ajanvarauslinkki', 'text', 300, false, '', 3, ''],
  ['privacyUrl', 'Tietosuojaselosteen osoite', 'text', 300, false, 'Jos teillä ei ole, saatte meiltä valmiin pohjan', 3, ''],
  ['brandColor', 'Yrityksen väri', 'color', 7, false, '', 3, ''],
  ['language', 'Chatin pääkieli', 'select', 2, false, '', 3, ''],
];

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function cleanForm(body) {
  const out = {};
  for (const [name, , , max] of FIELDS) {
    out[name] = String((body && body[name]) || '')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
      .trim()
      .slice(0, max);
  }
  if (!['fi', 'sv', 'en'].includes(out.language)) out.language = 'fi';
  if (!/^#[0-9a-fA-F]{6}$/.test(out.brandColor)) out.brandColor = '#0f6475';
  return out;
}

function formProblems(f) {
  const problems = [];
  for (const [name, label, , , required] of FIELDS) if (required && !f[name]) problems.push(`${label} puuttuu`);
  const emails = f.ownerEmail.split(/[,;\s]+/).filter(Boolean);
  if (f.ownerEmail && (!emails.length || emails.some((e) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)))) problems.push('Tarkista sähköpostiosoite');
  if (f.website && !hostnameOf(f.website)) problems.push('Tarkista verkkosivujen osoite');
  return problems;
}

function hostnameOf(website) {
  try {
    const h = new URL(/^https?:\/\//i.test(website) ? website : `https://${website}`).hostname.toLowerCase();
    return /\./.test(h) ? h : null;
  } catch {
    return null;
  }
}

function renderForm(token, values = {}, problems = []) {
  const v = (n) => esc(values[n] || '');
  const field = ([name, label, type, max, required, hint, , placeholder]) => {
    const ph = placeholder ? ` placeholder="${esc(placeholder)}"` : '';
    let input;
    if (type === 'textarea') input = `<textarea name="${name}" maxlength="${max}" rows="${name === 'services' ? 7 : 3}"${ph}${required ? ' required' : ''}>${v(name)}</textarea>`;
    else if (type === 'color') input = `<input type="color" name="${name}" value="${v(name) || '#0f6475'}">`;
    else if (name === 'language')
      input = `<select name="language">${[['fi', 'Suomi'], ['sv', 'Ruotsi'], ['en', 'Englanti']].map(([k, l]) => `<option value="${k}"${values.language === k ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
    else input = `<input type="${name.toLowerCase().includes('email') ? 'email' : name === 'phone' ? 'tel' : 'text'}" name="${name}" maxlength="${max}" value="${v(name)}"${ph}${required ? ' required' : ''}>`;
    return `<label><span>${esc(label)}</span>${input}${hint ? `<small>${esc(hint)}</small>` : ''}</label>`;
  };
  const section = (n) => FIELDS.filter((f) => f[6] === n).map(field).join('\n');
  const extrasFilled = FIELDS.some((f) => f[6] === 3 && values[f[0]] && !['language', 'brandColor'].includes(f[0]));
  return `<!doctype html><html lang="fi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Chat-avustajan tiedot</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; background: #f3f5f6; color: #17212b; }
  header { background: #0f6475; color: #fff; padding: 26px 18px 22px; }
  header h1 { margin: 0 0 6px; font-size: 24px; } header p { margin: 0; opacity: .92; line-height: 1.45; }
  main { max-width: 640px; margin: 0 auto; padding: 18px 14px 60px; }
  .box { background: #fff; border-radius: 16px; padding: 20px; border: 1px solid #e1e6e9; margin-bottom: 14px; }
  h2 { font-size: 17px; margin: 0 0 16px; display: flex; gap: 10px; align-items: center; }
  h2 i { font-style: normal; background: #0f6475; color: #fff; width: 28px; height: 28px; border-radius: 50%; display: inline-grid; place-items: center; font-size: 14px; }
  label { display: block; margin-bottom: 16px; } label > span { display: block; font-weight: 600; margin-bottom: 6px; }
  input[type=text], input[type=email], input[type=tel], textarea, select { width: 100%; font: inherit; font-size: 16px; padding: 11px 12px; border: 1.5px solid #d4dadd; border-radius: 10px; background: #fff; }
  input:focus, textarea:focus { outline: none; border-color: #0f6475; }
  textarea { resize: vertical; } input[type=color] { width: 70px; height: 42px; border: 0; padding: 0; background: none; }
  ::placeholder { color: #a3adb3; }
  small { display: block; color: #66737b; margin-top: 4px; font-size: 13px; }
  details { background: #fff; border-radius: 16px; border: 1px solid #e1e6e9; margin-bottom: 14px; }
  summary { padding: 18px 20px; font-weight: 700; cursor: pointer; font-size: 16px; list-style: none; }
  summary::after { content: " ＋"; color: #0f6475; } details[open] summary::after { content: " －"; }
  summary small { font-weight: 400; display: block; }
  details > div { padding: 0 20px 6px; }
  .err { background: #fdecea; border: 1px solid #f5c2bc; color: #8a2a20; padding: 12px 16px; border-radius: 10px; margin-bottom: 14px; }
  button { background: #0f6475; color: #fff; border: 0; border-radius: 12px; padding: 16px 26px; font-size: 17px; font-weight: 700; cursor: pointer; width: 100%; }
  .hp { position: absolute; left: -5000px; }
  .note { font-size: 13.5px; color: #52606d; text-align: center; margin: 10px 0 0; }
</style></head><body>
<header><h1>Chat-avustajan tiedot</h1><p>Noin 5 minuuttia. Chat vastaa asiakkaillenne näiden tietojen perusteella, ja tarkistamme kaiken ennen käyttöönottoa.</p></header>
<main>
${problems.length ? `<div class="err"><b>Tarkista nämä:</b><br>${problems.map(esc).join('<br>')}</div>` : ''}
<form method="post" action="/aloitus/${esc(token)}">
<div class="box"><h2><i>1</i>Yrityksen tiedot</h2>${section(1)}</div>
<div class="box"><h2><i>2</i>Mitä teette</h2>${section(2)}</div>
<details${extrasFilled ? ' open' : ''}><summary>Lisätiedot (vapaaehtoinen)<small>Työajat, usein kysytyt kysymykset, väri ym. Voi ohittaa.</small></summary><div>${section(3)}</div></details>
<label class="hp" aria-hidden="true">Älä täytä<input type="text" name="website2" tabindex="-1" autocomplete="off"></label>
<button>Lähetä tiedot</button>
<p class="note">Voitte täydentää tietoja myöhemmin – kertokaa vain meille.</p>
</form></main></body></html>`;
}

function renderThanks() {
  return `<!doctype html><html lang="fi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Kiitos</title></head>
<body style="margin:0;font-family:system-ui,-apple-system,Arial,sans-serif;background:#f3f5f6;color:#17212b">
<div style="max-width:460px;margin:70px auto;background:#fff;border-radius:16px;border:1px solid #e1e6e9;padding:30px;text-align:center">
<div style="font-size:44px">✅</div><h1 style="font-size:22px">Kiitos, tiedot saatiin!</h1>
<p style="color:#52606d;line-height:1.55">Tarkistamme tiedot ja rakennamme chat-avustajanne. Saatte meiltä pian testilinkin ja ohjeet, joilla chat lisätään verkkosivuillenne.</p>
</div></body></html>`;
}

// ---------- drafts ----------
function slugify(name) {
  const base = String(name)
    .toLowerCase()
    .replace(/[äå]/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/\b(oy|oyj|ab|ky|tmi|ay|ltd)\b\.?/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'uusi-asiakas';
  const taken = new Set(listClientIds());
  let id = base.length < 2 ? `${base}-oy` : base;
  for (let n = 2; taken.has(id) || !isValidClientId(id); n++) id = `${base}-${n}`;
  return id;
}

function draftPath(id) {
  return path.join(DRAFTS_DIR, `${id}.json`);
}
function saveDraft(d) {
  fs.mkdirSync(DRAFTS_DIR, { recursive: true });
  fs.writeFileSync(draftPath(d.id) + '.tmp', JSON.stringify(d, null, 2));
  fs.renameSync(draftPath(d.id) + '.tmp', draftPath(d.id));
}
function loadDraft(id) {
  if (!/^[0-9a-f]{12}$/.test(String(id))) return null;
  try {
    return JSON.parse(fs.readFileSync(draftPath(id), 'utf8'));
  } catch {
    return null;
  }
}
function listDrafts() {
  if (!fs.existsSync(DRAFTS_DIR)) return [];
  return fs
    .readdirSync(DRAFTS_DIR)
    .filter((f) => /^[0-9a-f]{12}\.json$/.test(f))
    .map((f) => loadDraft(f.slice(0, 12)))
    .filter(Boolean)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
}

// A plain info sheet made directly from the answers (used if the AI is not available).
function infoFromAnswers(f) {
  const sec = (title, text) => (text ? `## ${title}\n\n${text}\n\n` : '');
  return (
    `# ${f.businessName}\n\nYhteystiedot: puhelin ${f.phone}${f.publicEmail ? `, sähköposti ${f.publicEmail}` : ''}${f.address ? `. Osoite: ${f.address}` : ''}.\n\n` +
    sec('Palvelut ja hinnat', f.services) +
    sec('Emme tee', f.notDone) +
    sec('Toiminta-alue', f.area) +
    sec('Aukioloajat', f.hours) +
    sec('Miten tarjous ja työ etenevät', f.process) +
    sec('Usein kysytyt kysymykset', f.faq)
  ).trim() + '\n';
}

// The company name is already in the chat header, so the greeting does not repeat it
// (Finnish name endings like "Virtasen" cannot be made automatically).
const GREETINGS = {
  fi: () => 'Hei! 👋 Kerron mielelläni palveluistamme ja hinnoista, tai otan tarjouspyynnön vastaan. Miten voin auttaa?',
  sv: () => 'Hej! 👋 Jag berättar gärna om våra tjänster och priser, eller tar emot en offertförfrågan. Hur kan jag hjälpa?',
  en: () => "Hi! 👋 I'm happy to tell you about our services and prices, or take a quote request. How can I help?",
};

// The client's config.json, built from the answers. Starts as a draft (not live).
function configFromAnswers(f) {
  const host = hostnameOf(f.website);
  const bare = host.replace(/^www\./, '');
  const shortName = f.businessName.replace(/\s+(oy|oyj|ab|ky|tmi|ay)\.?$/i, '');
  return {
    businessName: f.businessName,
    ownerName: f.ownerName,
    ownerEmail: f.ownerEmail.split(/[,;\s]+/).filter(Boolean),
    reminderHours: 24,
    brandColor: f.brandColor,
    allowedDomains: [bare, `www.${bare}`],
    defaultLanguage: f.language,
    greeting: { fi: GREETINGS.fi(shortName), sv: GREETINGS.sv(shortName), en: GREETINGS.en(shortName) },
    bookingLink: f.bookingLink || '',
    privacyPolicyUrl: f.privacyUrl || `https://${host}`,
    monthlyMessageLimit: 2000,
    contact: { phone: f.phone, email: f.publicEmail || '' },
    demo: { isFictional: false, tagline: shortName, address: f.address || '', businessId: f.businessId || '' },
    draft: true,
  };
}

function newDraft(form, ip) {
  const d = {
    id: crypto.randomBytes(6).toString('hex'),
    createdAt: new Date().toISOString(),
    status: 'writing',
    form,
    suggestedId: slugify(form.businessName),
    info: infoFromAnswers(form),
    aiWritten: false,
    ipHash: crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 12),
  };
  saveDraft(d);
  return d;
}

module.exports = {
  createInviteToken,
  inviteValid,
  cleanForm,
  formProblems,
  renderForm,
  renderThanks,
  newDraft,
  saveDraft,
  loadDraft,
  listDrafts,
  configFromAnswers,
  infoFromAnswers,
  hostnameOf,
  INVITE_DAYS,
};
