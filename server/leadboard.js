// The lead board: every company we can contact, with its status, salesperson and notes.
//   /leads?k=<sales key or admin key>        the board (filters, search, change status)
//   /leads.xlsx?k=...                         the same as an Excel file (download to your Mac)
// The robot's steps (emailed / replied / "no thanks" / bounced) come from leads/leads.json;
// what people choose comes from leadstatus.js. A person's choice always wins.

const fs = require('fs');
const path = require('path');
const { STATUSES } = require('./leadstatus');
const { makeXlsx } = require('./xlsx');

const LEADS_FILE = process.env.LEADS_FILE || path.join(__dirname, '..', 'leads', 'leads.json');
const LABEL = Object.fromEntries(STATUSES.map((s) => [s.id, s.label]));
const COLOR = Object.fromEntries(STATUSES.map((s) => [s.id, s.color]));
// Order on the board: things that need action first.
const ORDER = ['replied', 'call', 'trial', 'client', 'emailed', 'new', 'notinterested', 'donotcontact', 'blocked', 'failed'];
// Statuses where nobody should write to the company again.
const STOP = ['notinterested', 'donotcontact', 'blocked', 'failed'];

function readLeads() {
  return require('./leadsdata').readLeadsFile().companies || {};
}

const day = (iso) => (iso ? new Date(iso).toLocaleDateString('fi-FI', { timeZone: 'Europe/Helsinki' }) : '');

// What the robot did, in plain words.
function robotNote(l) {
  const quote = (t) => (t ? `: "${String(t).slice(0, 120)}"` : '');
  if (l.optOut) return `${l.complaint ? '⚠️ Complained' : 'Asked not to be contacted'} ${day(l.optOutAt || l.repliedAt)}${quote(l.optOutText)}`;
  if (l.bouncedAt) {
    const why = { address: "the address doesn't exist", blocked: 'their mail server blocked us', full: 'their mailbox is full', other: 'delivery failed' }[l.bounceKind] || 'delivery failed';
    return `Email failed ${day(l.bouncedAt)}: ${why}${l.bounceKind === 'blocked' || l.bounceKind === 'other' ? quote(l.bounceReason) : ''}`;
  }
  if (l.repliedAt) return `Replied ${day(l.repliedAt)}${quote(l.replySnippet) || ': read it in Gmail'}`;
  if (l.followUpAt) return `Robot emailed ${day(l.emailedAt)}, reminder ${day(l.followUpAt)}`;
  if (l.emailedAt) return `Robot emailed ${day(l.emailedAt)}`;
  if ((l.hasChat || []).length) return `Has a chat now: ${l.hasChat.join(', ')}`;
  return l.whatsapp ? 'Has a WhatsApp button (no chat)' : '';
}

function effectiveStatus(l, st) {
  if (st && st.status && st.status !== 'new') return st.status;
  if (l.optOut) return 'donotcontact'; // they asked us to stop: the robot never writes to them again
  if (l.bouncedAt) return l.bounceKind === 'blocked' ? 'blocked' : 'failed';
  if (l.repliedAt) return 'replied';
  if (l.emailedAt) return 'emailed';
  return 'new';
}

// All companies on the list, with their combined status.
function boardRows(statuses) {
  const leads = readLeads();
  return Object.values(leads)
    // On the board: companies we can contact, plus any that a person or the robot already handled.
    .filter((l) => l.ready || l.emailedAt || statuses[l.businessId])
    .map((l) => {
      const st = statuses[l.businessId] || {};
      return { lead: l, st, status: effectiveStatus(l, st), robot: robotNote(l) };
    })
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (b.st.updatedAt || '').localeCompare(a.st.updatedAt || '') || a.lead.name.localeCompare(b.lead.name, 'fi'));
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url || '';
  }
}

function renderBoard({ statuses, key, filter, query, message, storage }) {
  const all = boardRows(statuses);
  const counts = Object.fromEntries(STATUSES.map((s) => [s.id, 0]));
  for (const r of all) counts[r.status]++;
  const q = (query || '').toLowerCase().trim();
  const shown = all.filter((r) => (!filter || r.status === filter) && (!q || [r.lead.name, r.lead.city, r.lead.line, r.lead.email, r.st.seller].join(' ').toLowerCase().includes(q)));
  const k = encodeURIComponent(key);
  const link = (f) => `/leads?k=${k}${f ? `&f=${f}` : ''}${q ? `&q=${encodeURIComponent(q)}` : ''}`;
  const back = `f=${encodeURIComponent(filter || '')}&q=${encodeURIComponent(q)}`;

  const tile = (id, label, n, color) =>
    `<a class="tile ${filter === id || (!filter && !id) ? 'on' : ''}" href="${link(id)}" style="--c:${color}"><b>${n}</b><span>${esc(label)}</span></a>`;

  const row = (r) => {
    const l = r.lead;
    const site = l.finalUrl || l.website;
    return `<tr id="c-${esc(l.businessId)}" style="--c:${COLOR[r.status]}">
<td class="co"><b>${esc(l.name)}</b><small>${esc(l.city)} · ${esc(l.line)}</small>
<small><a href="${esc(site)}" target="_blank" rel="noopener">${esc(domainOf(site))}</a> · ${esc(l.email || '')}</small>
${r.robot ? `<small class="robot">🤖 ${esc(r.robot)}</small>` : ''}</td>
<td colspan="3"><form method="post" action="/leads/status/${esc(l.businessId)}?k=${k}&${back}" class="f">
<select name="status" aria-label="Status for ${esc(l.name)}">${STATUSES.map((s) => `<option value="${s.id}"${s.id === r.status ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
<input name="seller" value="${esc(r.st.seller || '')}" placeholder="Salesperson" maxlength="60" aria-label="Salesperson">
<input name="note" value="${esc(r.st.note || '')}" placeholder="Notes (e.g. call Tue 10:00)" maxlength="500" aria-label="Notes" class="note">
<button>Save</button>${r.st.updatedAt ? `<small class="when">changed ${esc(day(r.st.updatedAt))}</small>` : ''}
</form></td>
<td class="act">${l.email && !STOP.includes(r.status) ? `<a href="/leads/viesti/${esc(l.businessId)}?k=${k}">✉️ Email</a>` : ''}</td></tr>`;
  };

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><meta name="referrer" content="no-referrer"><title>Lead board</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; background: #f3f5f6; color: #17212b; }
  header { background: #0f6475; color: #fff; padding: 18px; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
  header h1 { margin: 0; font-size: 22px; }
  header a { color: #fff; font-weight: 700; text-decoration: none; background: rgba(255,255,255,.16); padding: 9px 14px; border-radius: 10px; }
  main { max-width: 1200px; margin: 0 auto; padding: 14px; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(118px, 1fr)); gap: 8px; margin-bottom: 12px; }
  .tile { background: #fff; border: 2px solid transparent; border-left: 8px solid var(--c); border-radius: 12px; padding: 10px 12px; text-decoration: none; color: #17212b; }
  .tile.on { border-color: #0f6475; border-left-color: var(--c); }
  .tile b { display: block; font-size: 24px; } .tile span { font-size: 13px; color: #4b5a63; }
  .search { display: flex; gap: 8px; margin-bottom: 12px; }
  .search input { flex: 1; padding: 11px; font-size: 16px; border: 1.5px solid #cfd8dd; border-radius: 10px; }
  .search button, .f button { background: #0f6475; color: #fff; border: 0; border-radius: 9px; padding: 9px 14px; font-weight: 700; font-size: 15px; cursor: pointer; font-family: inherit; }
  .msg { background: #fff4d6; padding: 10px 12px; border-radius: 10px; margin-bottom: 12px; }
  .msg.ok { background: #d9f2df; }
  table { width: 100%; border-collapse: separate; border-spacing: 0 8px; }
  tr { background: #fff; }
  td { padding: 12px; vertical-align: top; }
  td:first-child { border-left: 8px solid var(--c); border-radius: 12px 0 0 12px; }
  td:last-child { border-radius: 0 12px 12px 0; }
  .co b { font-size: 16px; } .co small { display: block; color: #4b5a63; margin-top: 3px; overflow-wrap: anywhere; }
  .co small.robot { color: #17212b; }
  .co a, .act a { color: #0f6475; }
  .act a { font-weight: 700; white-space: nowrap; text-decoration: none; }
  .f { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .f select, .f input { padding: 9px; font-size: 15px; border: 1.5px solid #cfd8dd; border-radius: 9px; font-family: inherit; background: #fff; }
  .f input { width: 150px; } .f input.note { flex: 1; min-width: 180px; }
  .when { color: #4b5a63; }
  .empty { text-align: center; color: #4b5a63; padding: 30px; }
  @media (max-width: 760px) {
    table, tbody, tr, td { display: block; width: 100%; }
    tr { border-left: 8px solid var(--c); border-radius: 12px; margin-bottom: 10px; }
    td:first-child { border-left: 0; } td { padding: 10px 12px; }
    .f input, .f select { width: 100%; }
  }
</style></head><body>
<header><h1>Lead board</h1><span><a href="/leads.xlsx?k=${k}">⬇ Download Excel</a> <a href="/myynti">Sales guide</a></span></header>
<main>
${storage.lastError ? `<p class="msg">⚠️ ${esc(storage.lastError)}</p>` : !storage.usingGitHub ? '<p class="msg">⚠️ Statuses are only saved on this server for now and are lost when it restarts (GITHUB_TOKEN is not set on Render).</p>' : ''}
${message ? `<p class="msg ${message.ok ? 'ok' : ''}">${esc(message.text)}</p>` : ''}
<nav class="tiles">${tile('', 'All', all.length, '#0f6475')}${ORDER.map((id) => tile(id, LABEL[id], counts[id], COLOR[id])).join('')}</nav>
<form class="search" method="get" action="/leads"><input type="hidden" name="k" value="${esc(key)}">${filter ? `<input type="hidden" name="f" value="${esc(filter)}">` : ''}
<input name="q" value="${esc(q)}" placeholder="Search: company, town, trade, salesperson" aria-label="Search"><button>Search</button></form>
${shown.length ? `<table><tbody>${shown.map(row).join('\n')}</tbody></table>` : '<p class="empty">No companies here.</p>'}
</main>
<script>
// Changing the status saves at once (no need to press Save).
document.querySelectorAll('.f select').forEach(function (s) { s.addEventListener('change', function () { s.form.submit(); }); });
</script>
</body></html>`;
}

// ---------- Excel ----------
function leadsXlsx(statuses) {
  const rows = boardRows(statuses);
  const leads = readLeads();
  const columns = [
    { header: 'Status', width: 15 },
    { header: 'Company', width: 32 },
    { header: 'Town', width: 13 },
    { header: 'Trade', width: 22 },
    { header: 'Email', width: 32 },
    { header: 'Website', width: 32 },
    { header: 'Salesperson', width: 16 },
    { header: 'Notes', width: 40 },
    { header: 'Robot', width: 32 },
    { header: 'Last change', width: 12 },
    { header: 'Business ID', width: 11 },
    { header: 'On list since', width: 12 },
  ];
  const sheet1 = {
    name: 'Leads',
    columns,
    rows: rows.map((r) => [
      LABEL[r.status],
      r.lead.name,
      r.lead.city,
      r.lead.line,
      r.lead.email || '',
      r.lead.finalUrl || r.lead.website || '',
      r.st.seller || '',
      r.st.note || '',
      r.robot,
      day(r.st.updatedAt),
      r.lead.businessId,
      r.lead.listedAt || '',
    ]),
    fills: rows.map((r) => COLOR[r.status]),
  };
  const counts = ORDER.map((id) => [LABEL[id], rows.filter((r) => r.status === id).length]);
  const sheet2 = {
    name: 'Summary',
    columns: [{ header: 'Status', width: 18 }, { header: 'Companies', width: 12 }],
    rows: [...counts, ['All', rows.length], ['', ''], ['Downloaded', day(new Date().toISOString())]],
    fills: [...ORDER.map((id) => COLOR[id]), null, null, null],
  };
  const onBoard = new Set(rows.map((r) => r.lead.businessId));
  const others = Object.values(leads)
    .filter((l) => !onBoard.has(l.businessId))
    .map((l) => [
      !l.checkedAt ? 'not checked yet' : l.noWebsite || !l.siteOk ? 'no website found' : (l.hasChat || []).length ? `already has a chat (${l.hasChat.join(', ')})` : 'no email on website',
      l.name,
      l.city,
      l.line,
      l.website || '',
      l.businessId,
    ])
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1], 'fi'));
  const sheet3 = {
    name: 'Not on the list',
    columns: [{ header: 'Why not', width: 30 }, { header: 'Company', width: 32 }, { header: 'Town', width: 13 }, { header: 'Trade', width: 22 }, { header: 'Website', width: 32 }, { header: 'Business ID', width: 11 }],
    rows: others,
  };
  const sheet4 = {
    name: 'Do not contact',
    columns: [{ header: 'Company', width: 32 }, { header: 'Why', width: 26 }, { header: 'Date', width: 12 }, { header: 'What they wrote / the server said', width: 60 }, { header: 'Email', width: 32 }, { header: 'Website', width: 32 }, { header: 'Business ID', width: 11 }],
    rows: flaggedList(rows).map((f) => [f.name, f.why, day(f.date), f.detail, f.email, f.website, f.businessId]),
  };
  return makeXlsx([sheet1, sheet2, sheet3, sheet4]);
}

// Everyone we must not write to again, and why. Newest first. (Also used for the Excel sheet.)
function flaggedList(rows) {
  const whyOf = (r) => {
    const l = r.lead;
    if (l.optOut) return l.complaint ? 'Complaint' : 'Asked not to be contacted';
    if (r.status === 'donotcontact') return 'Marked "do not contact"';
    if (r.status === 'notinterested') return 'Not interested';
    if (r.status === 'blocked') return 'Blocked us';
    return 'Email failed';
  };
  const reasons = { address: "The address doesn't exist", full: 'Mailbox full' };
  return rows
    .filter((r) => STOP.includes(r.status) || r.lead.optOut || r.lead.bouncedAt)
    .map((r) => {
      const l = r.lead;
      const date = l.optOut ? l.optOutAt || l.repliedAt : l.bouncedAt || r.st.updatedAt;
      const detail = l.optOut ? l.optOutText : l.bouncedAt ? l.bounceReason || reasons[l.bounceKind] : r.st.note;
      return { name: l.name, email: l.email || '', website: l.finalUrl || l.website || '', businessId: l.businessId, why: whyOf(r), date: date || '', detail: detail || '', urgent: !!l.complaint };
    })
    .sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

// ---------- numbers for the admin page ----------
const REACHED = { replied: 1, call: 2, trial: 3, client: 4 };
function salesSummary(statuses) {
  const file = require('./leadsdata').readLeadsFile();
  const leads = Object.values(file.companies || {});
  const rows = boardRows(statuses);
  const weekAgo = Date.now() - 7 * 864e5;
  const contacted = rows.filter((r) => r.lead.emailedAt || (r.st.status && r.st.status !== 'new'));
  const atLeast = (lvl) => rows.filter((r) => (REACHED[r.status] || 0) >= lvl).length;
  const sellers = {};
  for (const r of rows) {
    const name = (r.st.seller || '').trim();
    if (!name) continue;
    const s = (sellers[name] = sellers[name] || { name, companies: 0, calls: 0, trials: 0, clients: 0 });
    s.companies++;
    if ((REACHED[r.status] || 0) >= 2) s.calls++;
    if ((REACHED[r.status] || 0) >= 3) s.trials++;
    if (r.status === 'client') s.clients++;
  }
  let mode = 'unknown';
  try {
    // The sending job's settings (it moved from leads.yml to outreach.yml).
    for (const f of ['outreach.yml', 'leads.yml']) {
      const p = path.join(__dirname, '..', '.github', 'workflows', f);
      const m = fs.existsSync(p) && fs.readFileSync(p, 'utf8').match(/^\s+OUTREACH_MODE:\s*(\w+)/m);
      if (m) {
        mode = m[1];
        break;
      }
    }
  } catch {}
  return {
    found: leads.length,
    contactable: rows.filter((r) => r.lead.ready).length,
    haveChat: leads.filter((l) => (l.hasChat || []).length).length,
    robotEmailed: leads.filter((l) => l.emailedAt).length,
    robotThisWeek: leads.filter((l) => l.emailedAt && new Date(l.emailedAt) > weekAgo).length,
    reminders: leads.filter((l) => l.followUpAt).length,
    bounced: leads.filter((l) => l.bouncedAt).length,
    asked: leads.filter((l) => l.optOut).length,
    complaints: leads.filter((l) => l.complaint).length,
    blocked: leads.filter((l) => l.bouncedAt && l.bounceKind === 'blocked').length,
    blockedThisWeek: leads.filter((l) => l.bouncedAt && l.bounceKind === 'blocked' && new Date(l.bouncedAt) > weekAgo).length,
    failed: leads.filter((l) => l.bouncedAt && l.bounceKind !== 'blocked').length,
    flagged: flaggedList(rows),
    contacted: contacted.length,
    replied: atLeast(1),
    calls: atLeast(2),
    trials: atLeast(3),
    clients: atLeast(4),
    notInterested: rows.filter((r) => r.status === 'notinterested').length,
    doNotContact: rows.filter((r) => r.status === 'donotcontact').length,
    sellers: Object.values(sellers).sort((a, b) => b.clients - a.clients || b.calls - a.calls || b.companies - a.companies),
    robotMode: mode,
    listUpdated: file.updated || null,
  };
}

module.exports = { renderBoard, leadsXlsx, boardRows, effectiveStatus, salesSummary, flaggedList };
