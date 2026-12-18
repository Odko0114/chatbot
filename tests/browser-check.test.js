// The real-browser chat check (scripts/browser-check.js), against pretend websites.
// Skipped automatically where Playwright is not installed.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { openBrowser, browserCheck } = require('../scripts/browser-check');

const PAGES = {
  '/plain': '<h1>Maalaus Oy</h1><p>Soita meille.</p>',
  // A chat added 2 seconds after the page loads (like Google Tag Manager does): invisible in the page's code.
  '/late-chat': `<h1>Remontti Oy</h1><script>setTimeout(function(){var s=document.createElement('script');s.src='https://embed.tawk.to/abc/default';document.head.appendChild(s)},2000)</script>`,
  '/chat-button': '<h1>Siivous Oy</h1><div id="chat-launcher" aria-label="Avaa chat" style="position:fixed;right:20px;bottom:20px;width:60px;height:60px;background:#08f;border-radius:50%"></div>',
  '/cookie-banner': '<h1>Putki Oy</h1><div id="cookie-consent" style="position:fixed;left:0;right:0;bottom:0;height:120px;background:#eee">Käytämme evästeitä</div>',
  // A chat that loads only after the visitor accepts cookies (very common in Finland).
  '/consent-chat': `<h1>Lattia Oy</h1><div id="banner" style="position:fixed;bottom:0;left:0;right:0">Käytämme evästeitä <button onclick="var s=document.createElement('script');s.src='https://app.leadoo.com/x.js';document.head.appendChild(s);this.parentNode.remove()">Hyväksy kaikki</button></div>`,
  // A WordPress "click to chat" WhatsApp button: not a chat assistant.
  '/whatsapp-button': '<h1>Ojala Ky</h1><div class="ht-ctc ht-ctc-chat" style="position:fixed;right:20px;bottom:20px;width:60px;height:60px"><a href="https://wa.me/358401">Chat</a></div>',
  '/js-email': `<h1>Sähkö Oy</h1><p id="e"></p><script>document.getElementById('e').innerHTML='<a href="mailto:'+'info'+'@'+'sahko.example'+'">Sähköposti</a>'</script><a href="https://wa.me/358401234567">WhatsApp</a>`,
};

let server, browser, base;
before(async () => {
  server = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html; charset=utf-8');
    res.end(`<!doctype html><html><body>${PAGES[req.url] || ''}</body></html>`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await openBrowser();
});
after(async () => {
  if (browser) await browser.close();
  await new Promise((r) => server.close(r));
});

test('real-browser chat check', { timeout: 120000 }, async (t) => {
  if (!browser) return t.skip('Playwright not installed');
  const plain = await browserCheck(browser, `${base}/plain`);
  assert.equal(plain.ok, true);
  assert.deepEqual(plain.chats, []);
  assert.deepEqual((await browserCheck(browser, `${base}/late-chat`)).chats, ['tawk.to'], 'finds a chat added after loading');
  assert.match((await browserCheck(browser, `${base}/chat-button`)).chats[0] || '', /chat button/);
  assert.deepEqual((await browserCheck(browser, `${base}/cookie-banner`)).chats, [], 'a cookie banner is not a chat');
  const consent = await browserCheck(browser, `${base}/consent-chat`);
  assert.deepEqual(consent.chats, ['Leadoo'], 'finds a chat that loads after accepting cookies');
  assert.equal(consent.cookiesAccepted, true);
  const wa = await browserCheck(browser, `${base}/whatsapp-button`);
  assert.deepEqual(wa.chats, [], 'a WhatsApp button is not a chat assistant');
  assert.equal(wa.whatsapp, true);
  const js = await browserCheck(browser, `${base}/js-email`);
  assert.deepEqual(js.mailtos, ['info@sahko.example'], 'finds an email shown by a script');
  assert.equal(js.whatsapp, true);
  assert.equal((await browserCheck(browser, 'http://127.0.0.1:1/nothing')).ok, false);
});
