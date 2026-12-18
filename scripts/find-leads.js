// Finds sales leads: renovation, painting and cleaning companies in South Ostrobothnia.
//   npm run leads            -> look for new companies + check their websites
//   npm run leads -- --list  -> show the list
//
// 1) Companies come from Finland's official, free company register (PRH / YTJ open data).
// 2) For each company with a website, we open the website once and note:
//    its public email address, whether it already has a chat, and a short description
//    (used to write a personal first email).
// Everything is saved in leads/leads.json. Nothing is emailed here.
//
// Runs every morning on GitHub (.github/workflows/leads.yml), because GitHub can open any website.

const fs = require('fs');
const { openBrowser, browserCheck } = require('./browser-check');
const path = require('path');

const FILE = path.join(__dirname, '..', 'leads', 'leads.json');
const API = 'https://avoindata.prh.fi/opendata-ytj-api/v3/companies';

// Towns to search (South Ostrobothnia). Add more towns here later.
const TOWNS = ['Seinäjoki', 'Lapua', 'Kauhava', 'Ilmajoki', 'Kurikka', 'Alavus', 'Kuortane', 'Lappajärvi', 'Ähtäri', 'Teuva', 'Kauhajoki', 'Alajärvi', 'Vimpeli', 'Evijärvi', 'Soini', 'Karijoki', 'Isojoki'];

// Business lines (TOL 2025 codes) that fit QuoteBot: they give quotes to households.
const LINES = {
  41200: 'Rakentaminen / remontit',
  43120: 'Maanrakennus',
  43210: 'Sähkötyöt',
  43220: 'LVI / putkityöt',
  43320: 'Puusepäntyöt / asennus',
  43330: 'Laatoitus ja lattiat',
  43341: 'Maalaus',
  43342: 'Lasitus',
  43390: 'Viimeistelytyöt',
  43910: 'Kattotyöt',
  43991: 'Rakennustyöt',
  43999: 'Erikoisrakentaminen',
  43249: 'Asennustyöt',
  81210: 'Siivous',
  81220: 'Erikoissiivous',
  81291: 'Siivous',
  81299: 'Siivous',
  81239: 'Siivous',
  81300: 'Viherrakentaminen',
};
const PREFIXES = ['41', '43', '81'];

// Things on a website that mean "this company already has a chat".
const CHAT_SIGNS = ['tawk.to', 'intercom', 'crisp.chat', 'giosg', 'leadoo', 'tidio', 'livechat', 'zendesk', 'hubspot', 'drift.com', 'smartsupp', 'facebook.com/customer_chat', 'chatbot', 'quotebot', 'userlike', 'jivosite', 'olark'];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString().slice(0, 10);

function load() {
  try {
    return JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch {
    return { companies: {} };
  }
}
function save(db) {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  const sorted = Object.fromEntries(Object.entries(db.companies).sort(([a], [b]) => a.localeCompare(b)));
  fs.writeFileSync(FILE, JSON.stringify({ updated: new Date().toISOString(), companies: sorted }, null, 1) + '\n');
}

function fi(descs) {
  return ((descs || []).find((d) => d.languageCode === '1') || (descs || [])[0] || {}).description || '';
}

// One company from the register -> a lead, or null if it doesn't fit.
function toLead(c) {
  const line = c.mainBusinessLine && c.mainBusinessLine.type;
  if (!LINES[line]) return null;
  if (c.endDate || (c.companySituations || []).length) return null; // closed, bankrupt, in liquidation
  if (String(c.status) !== '2') return null; // 2 = registered (active)
  const url = (c.website && c.website.url) || ''; // empty: we try to guess it later
  const name = ((c.names || []).find((n) => !n.endDate) || (c.names || [])[0] || {}).name;
  const addr = (c.addresses || [])[0] || {};
  const city = fi((addr.postOffices || []).map((p) => ({ languageCode: p.languageCode, description: p.city })));
  return {
    businessId: c.businessId.value,
    name,
    line: LINES[line],
    lineCode: line,
    form: fi((c.companyForms || [])[0] && c.companyForms[0].descriptions),
    city: city ? city[0] + city.slice(1).toLowerCase() : '',
    website: !url ? '' : /^https?:\/\//i.test(url) ? url : `https://${url.replace(/^\/+/, '')}`,
    registered: c.registrationDate || (c.businessId && c.businessId.registrationDate) || '',
  };
}

async function fetchRegister(town, prefix) {
  const out = [];
  for (let page = 1; page <= 20; page++) {
    const url = `${API}?location=${encodeURIComponent(town)}&mainBusinessLine=${prefix}&page=${page}`;
    const res = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(`register ${res.status} for ${town} ${prefix}`);
    const data = await res.json();
    out.push(...(data.companies || []));
    if (!data.companies || data.companies.length < 100 || out.length >= data.totalResults) break;
    await sleep(500);
  }
  return out;
}

// ---------- website check ----------
async function getPage(url) {
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: AbortSignal.timeout(12000),
      headers: { 'user-agent': 'Mozilla/5.0 (compatible; lead-check/1.0)', accept: 'text/html' },
    });
    if (!res.ok) return null;
    const type = res.headers.get('content-type') || '';
    if (!type.includes('html')) return null;
    return { url: res.url, html: (await res.text()).slice(0, 600000) };
  } catch {
    return null;
  }
}

function textOf(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

function findEmails(html) {
  const decoded = html
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/\s*(\[at\]|\(at\)|\{at\}| at )\s*/gi, '@')
    .replace(/\s*(\[dot\]|\(dot\)| dot | piste )\s*/gi, '.');
  const found = decoded.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) || [];
  return [...new Set(found.map((e) => e.toLowerCase().replace(/\.$/, '')))].filter(
    (e) => !/\.(png|jpe?g|gif|webp|svg)$/.test(e) && !/(example|sentry|wixpress|domain|email)\./.test(e) && !/^(etunimi|firstname|nimi|name|sukunimi)[.@]/.test(e)
  );
}

// General addresses (info@, toimisto@) are best for a first business email.
function bestEmail(emails, website) {
  let host = '';
  try {
    host = new URL(website).hostname.replace(/^www\./, '');
  } catch {}
  const score = (e) => (/^(info|toimisto|myynti|asiakaspalvelu|tilaukset|posti|office|sales|kontakt|yhteys)@/.test(e) ? 0 : 1) + (host && e.endsWith('@' + host) ? 0 : 2);
  return [...emails].sort((a, b) => score(a) - score(b))[0] || '';
}

// Many companies have a website but didn't tell the register. Try the obvious addresses
// ("Lakeuden Lattia Oy" -> lakeudenlattia.fi, lakeuden-lattia.fi) and keep one only if
// the page mentions the company's name or business ID.
const FORMS = /\b(oy|ab|ky|ay|tmi|ltd|oyj|kommandiittiyhtiö|avoin yhtiö|osakeyhtiö|ky:n)\b/gi;
function plain(s) {
  return s.toLowerCase().replace(/[äå]/g, 'a').replace(/ö/g, 'o').replace(/é/g, 'e');
}
function guessUrls(name) {
  const words = plain(name.replace(FORMS, ' ').replace(/&/g, ' ja ')).match(/[a-z0-9]+/g) || [];
  if (!words.length || words.join('').length < 4) return [];
  const joined = words.join('');
  const dashed = words.join('-');
  return [...new Set([`${joined}.fi`, `${dashed}.fi`, `${joined}.com`])].map((d) => `https://${d}`);
}
async function guessWebsite(lead) {
  const words = plain(lead.name.replace(FORMS, ' ')).match(/[a-z0-9]{3,}/g) || [];
  for (const url of guessUrls(lead.name)) {
    const page = await getPage(url);
    if (!page) continue;
    const text = plain(textOf(page.html).slice(0, 20000) + ' ' + page.html.slice(0, 5000));
    if (text.includes(lead.businessId) || (words.length && words.every((w) => text.includes(w)))) return url;
  }
  return '';
}

async function checkWebsite(lead) {
  if (!lead.website) {
    const guessed = await guessWebsite(lead);
    if (!guessed) return { siteOk: false, noWebsite: true, checkedAt: today() };
    lead.website = guessed;
    lead.websiteGuessed = true;
  }
  const home = await getPage(lead.website);
  if (!home) return { siteOk: false, checkedAt: today() };
  const pages = [home];
  // Also open up to 2 contact pages.
  const links = [...home.html.matchAll(/href=["']([^"'#]+)["']/gi)].map((m) => m[1]).filter((h) => /yhtey|contact|kontakt|ota-yhteytta|meista|about/i.test(h));
  for (const href of [...new Set(links)].slice(0, 2)) {
    try {
      const u = new URL(href, home.url);
      if (u.hostname !== new URL(home.url).hostname) continue;
      const p = await getPage(u.href);
      if (p) pages.push(p);
    } catch {}
  }
  const allHtml = pages.map((p) => p.html).join('\n');
  const lower = allHtml.toLowerCase();
  const emails = findEmails(allHtml);
  const title = textOf((home.html.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '').slice(0, 150);
  const description = textOf((home.html.match(/<meta[^>]+name=["']description["'][^>]*content=["']([^"']*)/i) || [])[1] || '').slice(0, 300);
  return {
    siteOk: true,
    finalUrl: home.url,
    email: bestEmail(emails, home.url),
    otherEmails: emails.slice(0, 5),
    hasChat: CHAT_SIGNS.filter((s) => lower.includes(s)),
    title,
    description,
    snippet: textOf(home.html).slice(0, 700),
    swedish: /\b(och|för|vi erbjuder|kontakta oss)\b/i.test(textOf(home.html).slice(0, 3000)),
    checkedAt: today(),
  };
}

// ---------- main ----------
async function main() {
  const db = load();
  if (process.argv.includes('--list')) {
    const rows = Object.values(db.companies);
    for (const r of rows) console.log([r.status, r.ready ? 'READY' : '', r.name, r.city, r.line, r.email || '-', r.hasChat && r.hasChat.length ? 'chat:' + r.hasChat.join('+') : ''].join(' | '));
    console.log(`\n${rows.length} companies, ${rows.filter((r) => r.ready).length} ready to contact.`);
    return;
  }

  // 1) New companies from the register.
  let added = 0;
  for (const town of TOWNS) {
    for (const prefix of PREFIXES) {
      let list = [];
      try {
        list = await fetchRegister(town, prefix);
      } catch (err) {
        console.warn(`  ! ${err.message}`);
        continue;
      }
      for (const c of list) {
        const lead = toLead(c);
        if (!lead) continue;
        const old = db.companies[lead.businessId];
        if (old) Object.assign(old, lead); // keep status and website check
        else {
          db.companies[lead.businessId] = { ...lead, status: 'new', foundAt: today() };
          added++;
        }
      }
      await sleep(300);
    }
    console.log(`${town}: done`);
  }
  save(db);

  // 2) Check websites that were never checked, or not in 60 days. Max 150 per run.
  const due = Object.values(db.companies)
    .filter((l) => !l.checkedAt || Date.now() - new Date(l.checkedAt) > 60 * 864e5)
    .slice(0, Number(process.env.LEADS_CHECK_LIMIT) || 400);
  let n = 0;
  for (let i = 0; i < due.length; i += 6) {
    await Promise.all(
      due.slice(i, i + 6).map(async (lead) => {
        Object.assign(lead, await checkWebsite(lead));
        // Ready = the website works, has an email to write to, and has no chat yet.
        lead.ready = !!(lead.siteOk && lead.email && !(lead.hasChat || []).length);
        // First day on the contact list.
        if (lead.ready && !lead.listedAt) lead.listedAt = today();
        n++;
      })
    );
    save(db);
    console.log(`  checked ${n}/${due.length} websites`);
  }
  save(db);

  // 3) Real-browser check (on GitHub): open each working website like a visitor, wait for
  //    everything to load, and look for a chat window. More reliable than reading the code.
  const browser = await openBrowser();
  let b = 0;
  if (browser) {
    const dueB = Object.values(db.companies)
      .filter((l) => l.siteOk && (!l.browserCheckedAt || l.browserCheckVersion !== 2 || Date.now() - new Date(l.browserCheckedAt) > 60 * 864e5))
      .slice(0, Number(process.env.LEADS_BROWSER_LIMIT) || 250);
    for (let i = 0; i < dueB.length; i += 3) {
      await Promise.all(
        dueB.slice(i, i + 3).map(async (lead) => {
          const r = await browserCheck(browser, lead.finalUrl || lead.website);
          b++;
          if (!r.ok) return; // site didn't open in the browser: keep the simple check's result
          if (lead.codeChatHints === undefined) lead.codeChatHints = lead.hasChat || [];
          // The browser's answer replaces the simple check. But if the page's code names a known
          // chat company, keep it as "has chat" even if the browser didn't see it (it may wait for
          // a cookie choice we couldn't make). Weak words like "chatbot" or "livechat" don't count.
          const strong = (lead.codeChatHints || []).filter((h) => !['chatbot', 'livechat', 'hubspot'].includes(h));
          lead.hasChat = r.chats.length ? r.chats : strong.map((h) => `${h} (in the page's code)`);
          lead.cookiesAccepted = r.cookiesAccepted;
          lead.whatsapp = r.whatsapp;
          if (!lead.email) {
            // Some websites show the email only after their scripts run.
            const emails = findEmails([r.text, ...r.mailtos].join('\n'));
            if (emails.length) {
              lead.email = bestEmail(emails, r.finalUrl);
              lead.otherEmails = emails.slice(0, 5);
            }
          }
          lead.browserCheckedAt = today();
          lead.browserCheckVersion = 2; // bump to re-check every site after improving the check
          lead.ready = !!(lead.siteOk && lead.email && !lead.hasChat.length);
          if (lead.ready && !lead.listedAt) lead.listedAt = today();
        })
      );
      if (i % 30 === 0) {
        save(db);
        console.log(`  browser-checked ${b}/${dueB.length} websites`);
      }
    }
    await browser.close();
    save(db);
  } else console.log('(Real-browser check skipped: Playwright is not installed here.)');

  const all = Object.values(db.companies);
  console.log(`\nNew companies: ${added}. Websites checked: ${n}. Browser-checked: ${b}.`);
  console.log(`Total: ${all.length} companies, ${all.filter((l) => l.ready).length} ready to contact, ${all.filter((l) => (l.hasChat || []).length).length} already have a chat.`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
