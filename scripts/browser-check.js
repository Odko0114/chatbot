// Opens a company website in a real browser (Chrome, through Playwright), waits until
// everything has loaded like for a real visitor, and looks for a chat window.
// Finds chats that are added later by other scripts (e.g. through Google Tag Manager),
// which reading the page's code alone cannot see.
//
// Used by scripts/find-leads.js when Playwright is installed (it is installed on GitHub only).

// Chat services, recognised by the addresses their chat window loads from.
const CHAT_VENDORS = [
  ['tawk.to', /tawk\.to/],
  ['Intercom', /intercom(cdn)?\.(io|com)|widget\.intercom/],
  ['Crisp', /crisp\.chat/],
  ['Giosg', /giosg\.com/],
  ['Leadoo', /leadoo\.com|lddt\.io/],
  ['Ninchat', /ninchat\.com/],
  ['Tidio', /tidio(chat)?\.co/],
  ['LiveChat', /livechatinc\.com|cdn\.livechat/],
  ['Zendesk chat', /zopim|zdassets\.com|zendesk\.com\/embeddable/],
  ['HubSpot chat', /usemessages\.com|hubspot\.com\/.*conversations/],
  ['Drift', /drift\.com|driftt\.com/],
  ['Smartsupp', /smartsupp(cdn)?\.com/],
  ['Userlike', /userlike(cdn)?\.com/],
  ['JivoChat', /jivosite\.com|jivo\.chat/],
  ['Olark', /olark\.com/],
  ['Freshchat', /freshchat\.com|wchat\.freshchat/],
  ['Trengo', /trengo\.(eu|com)/],
  ['Chatra', /chatra\.(io|com)/],
  ['Landbot', /landbot\.io/],
  ['Chatbase', /chatbase\.co/],
  ['Botpress', /botpress\.(cloud|com)/],
  ['ManyChat', /manychat\.com/],
  ['Facebook Messenger', /connect\.facebook\.net\/.*customerchat|facebook\.com\/.*customer_chat/],
  ['Tawk/other chat', /chatwoot|purechat|getbutton\.io|kommunicate\.io|voiceflow\.com/],
  ['QuoteBot', /quotebot-crp1\.onrender\.com\/widget\.js/],
];

// Runs inside the page: clicks "accept cookies" like a normal visitor. Many sites load their
// chat only after that. Returns true if something was clicked.
function acceptCookies() {
  const ids = ['#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', '#CybotCookiebotDialogBodyButtonAccept', '#onetrust-accept-btn-handler', '.cky-btn-accept', '.cmplz-accept', '#cookie_action_close_header', '.cc-allow', '.cc-accept', '#accept-all-cookies'];
  for (const sel of ids) {
    const el = document.querySelector(sel);
    if (el && el.offsetParent !== null) return el.click(), true;
  }
  const words = /^(hyväksy( kaikki)?( evästeet)?|salli( kaikki)?( evästeet)?|hyväksyn|sallin|accept( all)?( cookies)?|allow( all)?( cookies)?|godkänn( alla)?|tillåt alla|ok|selvä)$/i;
  for (const el of document.querySelectorAll('button, a, [role=button], input[type=button], input[type=submit]')) {
    const t = (el.innerText || el.value || '').trim();
    if (t.length < 40 && words.test(t) && el.offsetParent !== null) return el.click(), true;
  }
  return false;
}

// Runs inside the page: a visible chat button/window fixed to the screen edge.
function pageScan() {
  const found = [];
  const chatWord = /\b(chat|chatti|keskustelu|live ?chat|messenger|kysy meiltä|asiakaspalvelu-?chat)\b/i;
  for (const el of document.querySelectorAll('body *')) {
    const cs = getComputedStyle(el);
    if (cs.position !== 'fixed' || cs.display === 'none' || cs.visibility === 'hidden') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 30 || r.height < 30 || r.width > 600 || r.height > 800) continue;
    if (r.bottom < innerHeight * 0.55) continue; // chat buttons sit low on the screen
    const label = [el.id, el.className && el.className.baseVal === undefined ? el.className : '', el.getAttribute('aria-label'), el.getAttribute('title'), el.tagName === 'IFRAME' ? el.getAttribute('src') : '']
      .join(' ')
      .slice(0, 400);
    if (/cookie|consent|evä|gdpr|scroll|back-?to-?top|whatsapp|ht-ctc|click-?to-?chat|wa-?chat/i.test(label)) continue; // WhatsApp buttons are not chat assistants
    if (chatWord.test(label) || (el.tagName === 'IFRAME' && /chat|messag/i.test(label))) found.push(label.trim().slice(0, 60));
  }
  const whatsapp = !!document.querySelector('a[href*="wa.me/"], a[href*="api.whatsapp.com"], a[href*="whatsapp://"], .ht-ctc, [class*="whatsapp"]');
  const text = document.body ? document.body.innerText.slice(0, 200000) : '';
  const mailtos = [...document.querySelectorAll('a[href^="mailto:"]')].map((a) => a.getAttribute('href').slice(7).split('?')[0]);
  return { found, whatsapp, text, mailtos };
}

async function openBrowser() {
  let chromium;
  try {
    ({ chromium } = require('playwright'));
  } catch {
    return null; // Playwright not installed: the simple check is used instead
  }
  return chromium.launch({ args: ['--no-sandbox'] });
}

// Returns { ok, chats: [...], whatsapp, emails: [...], finalUrl } or { ok: false }.
async function browserCheck(browser, url) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    locale: 'fi-FI',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36',
  });
  const page = await context.newPage();
  const requested = new Set();
  page.on('request', (r) => requested.add(r.url()));
  try {
    const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
    if (!res || res.status() >= 400) return { ok: false };
    // Wait for late scripts (chat windows often appear a few seconds after the page).
    await page.waitForLoadState('networkidle', { timeout: 12000 }).catch(() => {});
    await page.waitForTimeout(3000);
    // Accept cookies like a visitor, then give the chat time to appear.
    const clicked = await page.evaluate(acceptCookies).catch(() => false);
    if (clicked) {
      await page.waitForLoadState('networkidle', { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(4000);
    }
    const scan = await page.evaluate(pageScan);
    const urls = [...requested].join('\n');
    const chats = CHAT_VENDORS.filter(([, re]) => re.test(urls)).map(([name]) => name);
    if (!chats.length && scan.found.length) chats.push(`chat button (${scan.found[0]})`);
    return { ok: true, chats: [...new Set(chats)], whatsapp: scan.whatsapp, cookiesAccepted: clicked, text: scan.text, mailtos: scan.mailtos, finalUrl: page.url() };
  } catch {
    return { ok: false };
  } finally {
    await context.close().catch(() => {});
  }
}

module.exports = { openBrowser, browserCheck, CHAT_VENDORS };
