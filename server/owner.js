// The owner page: a private page where a business owner sees all their quote
// requests, marks them handled, and sees this month's numbers.
//
// Access is by a secret link (no password): /omistaja/<client-id>?k=<key>
// The key is calculated from a server secret (OWNER_LINK_SECRET) and the client id,
// so it never has to be stored anywhere. To replace a leaked link, add
// "ownerLinkVersion": 2 (or 3, ...) to the client's config.json.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { DATA_DIR, monthKey } = require('./storage');
const { publicBaseUrl } = require('./urls');

let fileSecret = null;
function secret() {
  if (process.env.OWNER_LINK_SECRET) return process.env.OWNER_LINK_SECRET;
  // Fallback: a random secret saved in the data folder. On Render's free plan the
  // data folder is wiped on restart, so links would change: set OWNER_LINK_SECRET there.
  if (!fileSecret) {
    const file = path.join(DATA_DIR, '.owner-link-secret');
    try {
      fileSecret = fs.readFileSync(file, 'utf8').trim();
    } catch {
      fileSecret = crypto.randomBytes(32).toString('hex');
      fs.mkdirSync(DATA_DIR, { recursive: true });
      fs.writeFileSync(file, fileSecret);
    }
  }
  return fileSecret;
}

function ownerKey(client) {
  const version = Number(client.config.ownerLinkVersion) || 1;
  return crypto.createHmac('sha256', secret()).update(`owner:${client.id}:${version}`).digest('base64url').slice(0, 32);
}

function ownerKeyMatches(client, key) {
  const expected = ownerKey(client);
  if (typeof key !== 'string' || key.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(key), Buffer.from(expected));
}

function ownerLink(client) {
  return `${publicBaseUrl()}/omistaja/${client.id}?k=${ownerKey(client)}`;
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function fmt(iso) {
  return new Date(iso).toLocaleString('fi-FI', { timeZone: 'Europe/Helsinki', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
}

// quotes: newest first. stats: monthStats() for this month. onlyWaiting: filter.
function renderOwnerPage(client, quotes, stats, { onlyWaiting = false } = {}) {
  const c = client.config;
  const key = ownerKey(client);
  const base = `/omistaja/${client.id}?k=${key}`;
  const waiting = quotes.filter((q) => !q.handledAt);
  const shown = (onlyWaiting ? waiting : quotes).slice(0, 200);
  const [y, m] = monthKey().split('-').map(Number);
  const monthName = new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString('fi-FI', { month: 'long', timeZone: 'UTC' });
  const answer = stats.avgAnswerSeconds == null ? '–' : `${Math.max(1, Math.round(stats.avgAnswerSeconds))} s`;

  const card = (r) => {
    const q = r.quote;
    const tel = q.phone.replace(/[^\d+]/g, '');
    const rows = [
      ['Työ', q.job_type],
      ['Alue', q.area],
      ['Ajankohta', q.preferred_timing],
      ['Lisätiedot', q.job_details],
      ['Sähköposti', q.email],
    ].filter(([, v]) => v);
    return `<article class="q ${r.handledAt ? 'done' : ''}">
  <div class="top"><span class="badge">${r.handledAt ? '✅ Hoidettu' : '🟡 Odottaa'}</span><span class="when">${esc(fmt(r.createdAt))}</span></div>
  <h2>${esc(q.name)}</h2>
  <dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
  ${
    (r.photos || []).length
      ? `<div class="photos">${r.photos
          .map((p) => {
            const u = `/omistaja/${esc(client.id)}/kuva/${esc(r.id)}/${esc(p)}?k=${esc(key)}`;
            return `<a href="${u}" target="_blank"><img src="${u}" alt="Asiakkaan kuva" loading="lazy"></a>`;
          })
          .join('')}</div>`
      : ''
  }
  <div class="actions">
    <a class="call" href="tel:${esc(tel)}">📞 ${esc(q.phone)}</a>
    ${
      r.handledAt
        ? `<span class="handled">Hoidettu ${esc(fmt(r.handledAt))}</span>`
        : `<form method="post" action="/omistaja/${esc(client.id)}/hoidettu/${esc(r.id)}?k=${esc(key)}${onlyWaiting ? '&nayta=odottavat' : ''}"><button>✓ Merkitse hoidetuksi</button></form>`
    }
  </div>
</article>`;
  };

  return `<!doctype html>
<html lang="fi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer">
<meta name="theme-color" content="${esc(c.brandColor)}">
<title>Tarjouspyynnöt – ${esc(c.businessName)}</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; background: #f3f5f6; color: #17212b; }
  header { background: ${esc(c.brandColor)}; color: #fff; padding: 22px 18px 18px; }
  header small { opacity: .85; font-size: 13px; }
  header h1 { margin: 2px 0 0; font-size: 22px; }
  main { max-width: 720px; margin: 0 auto; padding: 16px 14px 60px; }
  .stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: -34px 0 16px; }
  .stat { background: #fff; border-radius: 14px; padding: 12px 8px; text-align: center; box-shadow: 0 4px 14px rgba(0,0,0,.06); }
  .stat b { display: block; font-size: 24px; color: ${esc(c.brandColor)}; }
  .stat span { font-size: 11.5px; color: #5b6770; line-height: 1.25; display: block; margin-top: 2px; }
  .month { font-size: 13px; color: #5b6770; margin: 0 2px 14px; }
  .tabs { display: flex; gap: 8px; margin-bottom: 14px; }
  .tabs a { flex: 1; text-align: center; padding: 10px; border-radius: 10px; text-decoration: none; font-weight: 600; font-size: 15px; background: #fff; color: #17212b; border: 1.5px solid #dfe4e7; }
  .tabs a.on { background: ${esc(c.brandColor)}; color: #fff; border-color: ${esc(c.brandColor)}; }
  .q { background: #fff; border-radius: 16px; padding: 16px; margin-bottom: 12px; border: 1px solid #e3e8eb; }
  .q.done { opacity: .72; }
  .top { display: flex; justify-content: space-between; align-items: center; font-size: 13px; color: #5b6770; }
  .badge { font-weight: 600; color: #17212b; }
  .q h2 { margin: 6px 0 8px; font-size: 19px; }
  dl { display: grid; grid-template-columns: auto 1fr; gap: 4px 12px; margin: 0 0 12px; font-size: 14.5px; }
  dt { color: #6b7780; } dd { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
  .photos { display: flex; gap: 6px; flex-wrap: wrap; margin: -4px 0 12px; }
  .photos img { width: 84px; height: 84px; object-fit: cover; border-radius: 10px; border: 1px solid #e3e8eb; display: block; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  .call { background: ${esc(c.brandColor)}; color: #fff; text-decoration: none; padding: 11px 16px; border-radius: 10px; font-weight: 700; font-size: 15px; }
  .actions button { background: #fff; color: ${esc(c.brandColor)}; border: 2px solid ${esc(c.brandColor)}; padding: 9px 14px; border-radius: 10px; font-weight: 700; font-size: 15px; cursor: pointer; font-family: inherit; }
  .handled { font-size: 13.5px; color: #2f7d4f; font-weight: 600; }
  .empty { text-align: center; color: #5b6770; padding: 40px 10px; }
  footer { text-align: center; font-size: 12.5px; color: #5b6770; margin-top: 26px; line-height: 1.6; }
  @media (max-width: 420px) { .stats { grid-template-columns: repeat(2, 1fr); } }
</style></head>
<body>
<header><small>Omistajan sivu</small><h1>${esc(c.businessName)}</h1></header>
<main>
  <div class="stats" style="margin-top:10px">
    <div class="stat"><b>${waiting.length}</b><span>odottaa yhteydenottoa</span></div>
    <div class="stat"><b>${stats.quotes.length}</b><span>tarjouspyyntöä ${esc(monthName)}ssa</span></div>
    <div class="stat"><b>${stats.conversations}</b><span>keskustelua ${esc(monthName)}ssa</span></div>
    <div class="stat"><b>${stats.afterHours}</b><span>iltaisin & viikonloppuisin</span></div>
  </div>
  <p class="month">Keskimääräinen vastausaika tässä kuussa: <b>${esc(answer)}</b></p>
  <nav class="tabs">
    <a href="${esc(base)}" class="${onlyWaiting ? '' : 'on'}">Kaikki (${quotes.length})</a>
    <a href="${esc(base)}&nayta=odottavat" class="${onlyWaiting ? 'on' : ''}">Odottavat (${waiting.length})</a>
  </nav>
  ${shown.length ? shown.map(card).join('\n') : `<p class="empty">${onlyWaiting ? 'Kaikki tarjouspyynnöt on hoidettu. 👍' : 'Ei vielä tarjouspyyntöjä.'}</p>`}
  <footer>Vinkki: lisää tämä sivu puhelimen kotinäytölle, niin se toimii kuin sovellus.<br>
  Älä jaa tätä linkkiä – kuka tahansa linkin saanut näkee tarjouspyynnöt.</footer>
</main>
</body></html>`;
}

module.exports = { ownerKey, ownerKeyMatches, ownerLink, renderOwnerPage, linkSecret: secret };
