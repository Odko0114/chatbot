// The ready-written first emails, and the sales key for the lead board (server/leadboard.js).
// The list comes from leads/leads.json, which GitHub updates every morning (scripts/find-leads.js).
// Rows never change order: new companies are added at the bottom, so the Status / Salesperson
// columns typed in the sheet stay next to the right company.
//
// Access: a SALES key (safe to share with salespeople: it opens only this list and the
// email pages, never the admin page or client data). The admin key also works.
// To replace a leaked sales key, set SALES_LINK_VERSION=2 on Render.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { linkSecret } = require('./owner');
const { publicBaseUrl } = require('./urls');

const LEADS_FILE = path.join(__dirname, '..', 'leads', 'leads.json');
const DEMO_PATH = '/demo/kaakelikuu';

function salesKey() {
  const version = process.env.SALES_LINK_VERSION || '1';
  return crypto.createHmac('sha256', linkSecret()).update(`sales:${version}`).digest('base64url').slice(0, 24);
}
function salesKeyMatches(key) {
  const expected = salesKey();
  if (typeof key !== 'string' || key.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected));
}
// The lead board link for salespeople (sales key: does not open the admin page).
function boardLink() {
  return `${publicBaseUrl()}/leads?k=${salesKey()}`;
}

// What their customers ask about, by trade (used in the email).
function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

// What their customers ask about, by trade: used in the first sentence of the email.
const WORK = {
  Siivous: ['siivousta', 'Paljonko muuttosiivous kaksioon maksaa?'],
  Erikoissiivous: ['siivousta', 'Paljonko ikkunanpesu maksaa?'],
  'LVI / putkityöt': ['putkiremonttia', 'Paljonko kylpyhuoneen putkiremontti maksaa?'],
  Sähkötyöt: ['sähkötöitä', 'Paljonko latauspisteen asennus maksaa?'],
  Maalaus: ['maalausta', 'Paljonko omakotitalon ulkomaalaus maksaa?'],
  'Laatoitus ja lattiat': ['laattaremonttia', 'Paljonko kylpyhuoneen laatoitus maksaa?'],
  Kattotyöt: ['kattoremonttia', 'Paljonko peltikaton uusiminen maksaa?'],
  Maanrakennus: ['maanrakennustöitä', 'Paljonko salaojitus omakotitaloon maksaa?'],
  Viherrakentaminen: ['pihatöitä', 'Paljonko pihan kivetys maksaa?'],
  Lasitus: ['lasitusta', 'Paljonko parvekelasitus maksaa?'],
  'Puusepäntyöt / asennus': ['keittiöremonttia', 'Paljonko keittiön kaapistojen asennus maksaa?'],
};
const DEFAULT_WORK = ['remonttia', 'Paljonko remontti maksaa ja milloin pääsette aloittamaan?'];

const SUBJECT = 'Kun puhelimeen ei ehdi vastata';
const NAME = '«NIMESI»';
const PHONE = '«PUHELIN»';

// "harri@esimerkkiputki.fi" -> "Harri", "ville.makela@..." -> "Ville". Only for an address on the
// company's own domain that looks like a person's first name; otherwise no name ("Hei,").
const NOT_NAMES = /^(info|toimisto|myynti|asiakaspalvelu|tilaukset|posti|office|sales|yhteys|huolto|tarjous|tarjoukset|laskutus|kontakt|admin|mail|webmaster|tuki|support|firma|yritys|työmaa|varaukset|ajanvaraus)$/;
function firstName(email, website) {
  const [local, domain] = String(email || '').toLowerCase().split('@');
  if (!local || !domain || domain !== domainOf(website || '')) return '';
  const m = /^([a-zåäö]{3,12})(?:[._-][a-zåäö-]{2,})?$/.exec(local);
  if (!m || NOT_NAMES.test(m[1]) || domain.replace(/[^a-z]/g, '').includes(m[1])) return '';
  // Email addresses can't have ä/ö: put them back for common names ("kyosti" -> "Kyösti").
  const FIX = { kyosti: 'Kyösti', paivi: 'Päivi', vaino: 'Väinö', yrjo: 'Yrjö', soren: 'Sören', bjorn: 'Björn', goran: 'Göran', jorgen: 'Jörgen', hakan: 'Håkan', asa: 'Åsa' };
  if (m[1] in FIX) return FIX[m[1]];
  return m[1][0].toUpperCase() + m[1].slice(1);
}

// The first email. «NIMESI» / «PUHELIN» are filled in by the salesperson on the email page
// (or by the robot from SENDER_NAME / SENDER_PHONE). Short on purpose: about 120 words, one link.
function emailBody(lead) {
  const [work, question] = WORK[lead.line] || DEFAULT_WORK;
  const site = lead.finalUrl || lead.website;
  const name = firstName(lead.email, site);
  return [
    `Hei${name ? ' ' + name : ''},`,
    '',
    `kun asiakas miettii illalla ${work} ja kysyy verkkosivuillanne "${question}", kuka hänelle vastaa? Moni ottaa silloin yhteyttä seuraavaan yritykseen.`,
    '',
    `Olemme opiskelijoita Seinäjoelta ja teimme chat-avustajan, joka sopisi myös teidän sivuillenne (${domainOf(site)}). Se vastaa asiakkaille teidän omilla hinnoillanne ympäri vuorokauden ja lähettää tarjouspyynnöt heti sähköpostiinne.`,
    '',
    'Kokeilkaa itse minuutissa (kuvitteellinen esimerkkiyritys):',
    `${publicBaseUrl()}${DEMO_PATH}?kokeile=1`,
    '',
    'Ensimmäinen kuukausi on ilmainen, ja asennamme kaiken puolestanne. Sen jälkeen 49 €/kk ilman sitoumuksia, ja ensimmäisten asiakkaiden hinta pysyy 49 eurossa myös jatkossa.',
    '',
    'Kiinnostaako? Vastatkaa vain "kyllä", niin hoidamme loput.',
    '',
    'Ystävällisin terveisin',
    NAME,
    PHONE,
    '',
    'P.S. Jos ette halua viestejä meiltä, vastatkaa "ei kiitos", niin emme ota enää yhteyttä.',
  ].join('\n');
}

// The one and only reminder, sent as a reply to the first email 7 days later if nobody answered.
function followUpBody(lead) {
  const name = firstName(lead.email, lead.finalUrl || lead.website);
  return [
    `Hei${name ? ' ' + name : ''},`,
    '',
    'palaan vielä lyhyesti viestiini viime viikolta. Ymmärrän hyvin, että arki on kiireistä.',
    '',
    'Jos haluatte kokeilla chat-avustajaa teidän sivuillanne kuukauden ilmaiseksi, vastatkaa vain "kyllä", niin teemme sen valmiiksi teidän tiedoillanne. Esimerkin näette täältä:',
    `${publicBaseUrl()}${DEMO_PATH}?kokeile=1`,
    '',
    'Tämä on viimeinen viestini, ellette itse vastaa.',
    '',
    'Ystävällisin terveisin',
    NAME,
    PHONE,
    '',
    'P.S. Jos ette halua viestejä meiltä, vastatkaa "ei kiitos".',
  ].join('\n');
}

function findLead(businessId) {
  return (require('./leadsdata').readLeadsFile().companies || {})[businessId] || null;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// The page behind "Avaa viesti": the salesperson types their name + phone once (saved in
// their own browser), then copies the email or opens it in their email app.
function renderEmailPage(lead, key, shell) {
  const site = lead.finalUrl || lead.website;
  return shell(`Email: ${lead.name}`, `<h1>${esc(lead.name)}</h1>
<p>${esc(lead.city)} · ${esc(lead.line)} · <a href="${esc(site)}" target="_blank" rel="noopener">${esc(domainOf(site))}</a> · <a href="/leads?k=${esc(encodeURIComponent(key))}#c-${esc(lead.businessId)}">← Lead board</a> · <a href="/myynti">Sales guide</a></p>
<div class="box"><h2 style="margin-top:0">Your details (only once: this browser remembers them)</h2>
<p><label>Your name<br><input id="sn" autocomplete="name" style="width:100%;max-width:340px;padding:9px;font-size:16px"></label></p>
<p><label>Your phone<br><input id="sp" autocomplete="tel" style="width:100%;max-width:340px;padding:9px;font-size:16px"></label></p>
<p id="warn" style="background:#fff4d6;padding:10px;border-radius:8px">⚠️ Fill in your name and phone before sending.</p></div>
<div class="box"><h2 style="margin-top:0">To</h2><div class="copy">${esc(lead.email)}</div>
<h2>Subject</h2><div class="copy">${esc(SUBJECT)}</div>
<h2>Message</h2><div class="copy" id="body" style="white-space:pre-wrap"></div>
<p><a id="mail" href="#" style="display:inline-block;background:#0f6475;color:#fff;padding:12px 18px;border-radius:10px;font-weight:700;text-decoration:none">✉️ Open in my email app</a></p>
<p><small>Read it before sending. After sending: on the lead board, write your name and set the status to "Emailed".</small></p></div>
<script>
(function () {
  var tpl = ${JSON.stringify(emailBody(lead)).replace(/</g, '\\u003c')};
  var to = ${JSON.stringify(lead.email).replace(/</g, '\\u003c')};
  var subject = ${JSON.stringify(SUBJECT)};
  var n = document.getElementById('sn'), p = document.getElementById('sp');
  function get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function set(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  n.value = get('qb-sales-name'); p.value = get('qb-sales-phone');
  function update() {
    set('qb-sales-name', n.value.trim()); set('qb-sales-phone', p.value.trim());
    var text = tpl.replace(${JSON.stringify(NAME)}, n.value.trim() || ${JSON.stringify(NAME)}).replace(${JSON.stringify(PHONE)}, p.value.trim() || ${JSON.stringify(PHONE)});
    document.getElementById('body').textContent = text;
    document.getElementById('mail').href = 'mailto:' + to + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(text.replace(/\\n/g, '\\r\\n'));
    document.getElementById('warn').style.display = n.value.trim() && p.value.trim() ? 'none' : '';
  }
  n.addEventListener('input', update); p.addEventListener('input', update); update();
})();
</script>`);
}

module.exports = { firstName, emailBody, followUpBody, findLead, renderEmailPage, salesKey, salesKeyMatches, boardLink, SUBJECT };
