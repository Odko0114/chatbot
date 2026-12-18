/*!
 * QuoteBot chat widget.
 * A business adds it to their website with ONE line:
 *   <script src="https://OUR-SERVER/widget.js" data-client="CLIENT-ID" defer></script>
 *
 * Plain JavaScript, no libraries. Everything lives inside a "Shadow DOM": a
 * sealed box on the page, so the website's styles can't change the chat, and
 * the chat's styles can't change the website.
 * The conversation is kept in sessionStorage (cleared when the browser tab
 * closes). No cookies.
 */
(function () {
  'use strict';
  if (window.QuoteBot) return; // already loaded on this page

  var script =
    document.currentScript ||
    document.querySelector('script[src*="widget.js"][data-client]');
  if (!script) return;
  var clientId = script.getAttribute('data-client');
  var server = new URL(script.src, location.href).origin;
  var STORE_KEY = 'quotebot:' + clientId;
  var MAX_LEN = 1000;
  var MAX_USER_MESSAGES = 30;
  var TEASER_DELAY_MS = 3500;
  var MAX_PHOTOS = 10;

  var TEXT = {
    fi: {
      open: 'Avaa chat',
      close: 'Sulje chat',
      placeholder: 'Kirjoita viesti…',
      send: 'Lähetä',
      ai: 'AI-avustaja',
      privacy: 'Tietosuoja',
      online: 'Paikalla nyt · vastaa heti',
      teaser: 'Hei! 👋 Kysy hintaa tai pyydä tarjous – vastaan heti.',
      chips: ['Mitä palvelut maksavat?', 'Haluan tarjouksen', 'Millä alueella toimitte?'],
      limit: 'Tämä keskustelu on saavuttanut enimmäispituuden. Ota yhteyttä suoraan: ',
      error: 'Pahoittelut, jokin meni pieleen. Soita tai lähetä sähköpostia suoraan: ',
      quoteSent: 'Tarjouspyyntö lähetetty ✓',
      typing: 'Avustaja kirjoittaa…',
      attach: 'Liitä kuvia',
      photosAttached: '📷 Liitin {n} kuvaa.',
      photoNeedsText: 'Kirjoita viesti kuvien kanssa, esim. mitä kuvissa näkyy.',
      photoError: 'Kuvan lähetys ei onnistunut. Kokeile toista kuvaa (JPG tai PNG).',
      photoLimit: 'Voit liittää enintään 10 kuvaa.',
      removePhoto: 'Poista kuva',
    },
    sv: {
      open: 'Öppna chatten',
      close: 'Stäng chatten',
      placeholder: 'Skriv ett meddelande…',
      send: 'Skicka',
      ai: 'AI-assistent',
      privacy: 'Dataskydd',
      online: 'Online nu · svarar direkt',
      teaser: 'Hej! 👋 Fråga om priser eller begär en offert – jag svarar direkt.',
      chips: ['Vad kostar era tjänster?', 'Jag vill ha en offert', 'Vilka områden betjänar ni?'],
      limit: 'Samtalet har nått sin maximala längd. Kontakta oss direkt: ',
      error: 'Tyvärr gick något fel. Ring eller mejla oss direkt: ',
      quoteSent: 'Offertförfrågan skickad ✓',
      typing: 'Assistenten skriver…',
      attach: 'Bifoga bilder',
      photosAttached: '📷 Jag bifogade {n} bild(er).',
      photoNeedsText: 'Skriv ett meddelande med bilderna, t.ex. vad de visar.',
      photoError: 'Bilden kunde inte skickas. Försök med en annan bild (JPG eller PNG).',
      photoLimit: 'Du kan bifoga högst 10 bilder.',
      removePhoto: 'Ta bort bilden',
    },
    en: {
      open: 'Open chat',
      close: 'Close chat',
      placeholder: 'Type a message…',
      send: 'Send',
      ai: 'AI assistant',
      privacy: 'Privacy',
      online: 'Online now · replies instantly',
      teaser: 'Hi! 👋 Ask about prices or request a quote – I reply instantly.',
      chips: ['What do your services cost?', 'I want a quote', 'Which areas do you cover?'],
      limit: 'This conversation has reached its maximum length. Please contact us directly: ',
      error: 'Sorry, something went wrong. Please call or email us directly: ',
      quoteSent: 'Quote request sent ✓',
      typing: 'The assistant is typing…',
      attach: 'Attach photos',
      photosAttached: '📷 I attached {n} photo(s).',
      photoNeedsText: 'Please write a message with the photos, e.g. what they show.',
      photoError: 'The photo could not be sent. Please try another photo (JPG or PNG).',
      photoLimit: 'You can attach up to 10 photos.',
      removePhoto: 'Remove photo',
    },
  };

  // ---------- saved conversation (sessionStorage) ----------
  function load() {
    try {
      var s = JSON.parse(sessionStorage.getItem(STORE_KEY));
      if (s && Array.isArray(s.messages) && typeof s.id === 'string') return s;
    } catch (e) {}
    return { id: newId(), messages: [], open: false, teaserClosed: false };
  }
  function save() {
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch (e) {}
  }
  function newId() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12);
  }

  var state = load();
  var cfg = null;
  var t = TEXT.fi;
  var lang = 'fi'; // language of the chat window (see pickLanguage)

  // The window uses the visitor's own language (Finnish or Swedish) if the business has a
  // greeting in it; otherwise the business's default language. English browsers keep the
  // default, because many Finns use English phone settings.
  function pickLanguage(c) {
    var nav = (navigator.languages && navigator.languages[0]) || navigator.language || '';
    var mine = nav.slice(0, 2).toLowerCase();
    if ((mine === 'fi' || mine === 'sv') && c.greeting && c.greeting[mine]) return mine;
    return TEXT[c.defaultLanguage] ? c.defaultLanguage : 'fi';
  }
  var busy = false;
  var els = {};

  // ---------- helpers ----------
  // Pick black or white text, whichever is easier to read on the brand colour.
  // Accessibility: a version of the brand colour dark enough to read as text on white (contrast 4.5:1).
  function lum(hex) {
    var n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].reduce(function (sum, c, i) {
      c /= 255;
      c = c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
      return sum + c * [0.2126, 0.7152, 0.0722][i];
    }, 0);
  }
  function readableOnWhite(hex) {
    var h = hex;
    for (var i = 0; i < 20 && 1.05 / (lum(h) + 0.05) < 4.5; i++) h = darker(h, 0.1);
    return h;
  }
  function textColorOn(hex) {
    var n = parseInt(hex.slice(1), 16);
    var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255;
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255 > 0.62 ? '#111' : '#fff';
  }
  // A darker version of the brand colour, for the header gradient.
  function darker(hex, amount) {
    var n = parseInt(hex.slice(1), 16);
    var f = 1 - amount;
    var r = Math.round(((n >> 16) & 255) * f), g = Math.round(((n >> 8) & 255) * f), b = Math.round((n & 255) * f);
    return '#' + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1);
  }
  function initials(name) {
    var words = String(name).replace(/\b(oy|ab|ky|tmi|ltd|oyj)\b\.?/gi, '').trim().split(/\s+/);
    return ((words[0] || '')[0] || '').toUpperCase() + ((words[1] || '')[0] || '').toUpperCase();
  }
  function contactText() {
    var c = (cfg && cfg.contact) || {};
    return [c.phone, c.email].filter(Boolean).join(' / ');
  }
  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) e.setAttribute(k, attrs[k]);
    if (text != null) e.textContent = text;
    return e;
  }
  // Adds text to an element, turning web addresses into clickable links.
  // (Built with real elements, never innerHTML, so nothing harmful can run.)
  function appendLinked(parent, text) {
    var re = /(https?:\/\/[^\s<>"')]+[^\s<>"').,!?])/g;
    var last = 0, m;
    while ((m = re.exec(text))) {
      if (m.index > last) parent.appendChild(document.createTextNode(text.slice(last, m.index)));
      parent.appendChild(el('a', { href: m[1], target: '_blank', rel: 'noopener noreferrer' }, m[1]));
      last = re.lastIndex;
    }
    if (last < text.length) parent.appendChild(document.createTextNode(text.slice(last)));
  }

  // ---------- styles (only apply inside the widget) ----------
  function css(brand) {
    var on = textColorOn(brand);
    var ink = readableOnWhite(brand); // brand colour used for text on white
    var dark = darker(brand, 0.35);
    return (
      ':host{all:initial}' +
      '*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}' +
      // round button
      '.bubble{position:fixed;right:22px;bottom:22px;width:62px;height:62px;border-radius:50%;border:0;cursor:pointer;' +
      'background:linear-gradient(145deg,' + brand + ',' + dark + ');color:' + on + ';box-shadow:0 10px 28px rgba(0,0,0,.28);' +
      'display:flex;align-items:center;justify-content:center;transition:transform .2s ease;z-index:2147483000;padding:0;margin:0}' +
      '.bubble:hover{transform:scale(1.07)}.bubble:focus-visible{outline:3px solid #222;outline-offset:3px}' +
      '.bubble svg{width:28px;height:28px;transition:transform .25s ease}' +
      '.bubble::after{content:"";position:absolute;inset:0;border-radius:50%;box-shadow:0 0 0 0 ' + brand + ';animation:ring 2.4s ease-out 1s 3}' +
      '@keyframes ring{0%{box-shadow:0 0 0 0 ' + brand + 'aa}100%{box-shadow:0 0 0 18px ' + brand + '00}}' +
      '.dot{position:absolute;top:3px;right:3px;width:14px;height:14px;border-radius:50%;background:#22c55e;border:2px solid #fff}' +
      // greeting teaser next to the button
      '.teaser{position:fixed;right:22px;bottom:98px;max-width:260px;background:#fff;color:#1f2328;border-radius:14px 14px 4px 14px;' +
      'padding:12px 34px 12px 14px;font-size:14px;line-height:1.45;box-shadow:0 10px 30px rgba(0,0,0,.18);cursor:pointer;z-index:2147483000;' +
      'opacity:0;transform:translateY(8px) scale(.98);transition:opacity .35s ease,transform .35s ease;pointer-events:none}' +
      '.teaser.show{opacity:1;transform:none;pointer-events:auto}' +
      '.teaser b{display:block;font-size:12px;color:#6b7580;font-weight:600;margin-bottom:2px}' +
      '.tx{position:absolute;top:4px;right:4px;width:30px;height:30px;border:0;background:transparent;color:#5b6670;font-size:20px;line-height:1;cursor:pointer;padding:0;border-radius:8px}' +
      '.tx:focus-visible,.topen:focus-visible{outline:2px solid #1f2328;outline-offset:2px}' +
      '.topen{display:block;width:100%;background:none;border:0;padding:0;margin:0;font:inherit;color:inherit;text-align:left;cursor:pointer}' +
      // chat window
      '.panel{position:fixed;right:22px;bottom:98px;width:380px;height:min(620px,calc(100vh - 124px));background:#fff;border-radius:18px;' +
      'box-shadow:0 18px 50px rgba(0,0,0,.28);display:flex;flex-direction:column;overflow:hidden;z-index:2147483001;color:#1f2328;' +
      'opacity:0;transform:translateY(14px) scale(.97);transform-origin:bottom right;pointer-events:none;visibility:hidden;' +
      'transition:opacity .22s ease,transform .22s ease,visibility 0s linear .22s}' +
      '.panel.open{opacity:1;transform:none;pointer-events:auto;visibility:visible;transition:opacity .22s ease,transform .22s ease}' +
      '.head{background:linear-gradient(135deg,' + brand + ',' + dark + ');color:' + on + ';padding:16px 14px 16px 16px;display:flex;align-items:center;gap:12px}' +
      '.av{position:relative;flex:none;width:42px;height:42px;border-radius:50%;background:rgba(255,255,255,.18);border:1.5px solid rgba(255,255,255,.45);' +
      'display:flex;align-items:center;justify-content:center;font-weight:700;font-size:15px;letter-spacing:.5px}' +
      '.av .dot{top:auto;bottom:-1px;right:-1px;width:12px;height:12px;border-color:' + dark + '}' +
      '.head .t{flex:1;min-width:0}.head .n{font-weight:650;font-size:16px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
      '.head .s{font-size:12.5px;opacity:.88;margin-top:2px}' +
      '.x{background:rgba(255,255,255,.12);border:0;color:inherit;cursor:pointer;width:34px;height:34px;border-radius:50%;display:flex;align-items:center;justify-content:center;padding:0}' +
      '.x:hover{background:rgba(255,255,255,.22)}.x:focus-visible{outline:2px solid currentColor}.x svg{width:18px;height:18px}' +
      '.msgs{flex:1;overflow-y:auto;padding:18px 14px 10px;background:#f5f6f8;display:flex;flex-direction:column;gap:8px;scroll-behavior:smooth}' +
      '.m{max-width:84%;padding:10px 14px;border-radius:18px;font-size:15px;line-height:1.45;white-space:pre-wrap;word-wrap:break-word;overflow-wrap:anywhere;animation:pop .22s ease}' +
      '@keyframes pop{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}' +
      '.m.bot{background:#fff;align-self:flex-start;border-bottom-left-radius:5px;box-shadow:0 1px 2px rgba(0,0,0,.07)}' +
      '.m.user{background:' + brand + ';color:' + on + ';align-self:flex-end;border-bottom-right-radius:5px}' +
      '.m a{color:inherit;text-decoration:underline}' +
      '.chips{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px;animation:pop .3s ease}' +
      '.chip{border:1.5px solid ' + ink + ';color:' + ink + ';background:#fff;border-radius:999px;padding:7px 12px;font-size:13.5px;cursor:pointer;font-weight:550;transition:background .15s,color .15s}' +
      '.chip:hover{background:' + ink + ';color:#fff}' +
      '.note{align-self:center;font-size:12.5px;color:#166534;background:#dcfce7;padding:5px 12px;border-radius:999px;font-weight:600;animation:pop .3s ease}' +
      '.typing{align-self:flex-start;background:#fff;border-radius:18px;border-bottom-left-radius:5px;padding:13px 15px;display:flex;gap:4px;box-shadow:0 1px 2px rgba(0,0,0,.07)}' +
      '.typing i{width:7px;height:7px;border-radius:50%;background:#9aa4ae;animation:qb 1.2s infinite ease-in-out}' +
      '.typing i:nth-child(2){animation-delay:.15s}.typing i:nth-child(3){animation-delay:.3s}' +
      '@keyframes qb{0%,60%,100%{transform:translateY(0);opacity:.5}30%{transform:translateY(-4px);opacity:1}}' +
      'form{display:flex;gap:8px;padding:12px;border-top:1px solid #eceef1;background:#fff;align-items:flex-end}' +
      'textarea{flex:1;resize:none;border:1.5px solid #dde1e6;border-radius:22px;padding:10px 15px;font-size:16px;line-height:1.35;max-height:110px;outline:none;color:#1f2328;background:#f8f9fa;transition:border-color .15s,background .15s}' +
      'textarea:focus{border-color:' + brand + ';background:#fff}' +
      '.send{flex:none;background:' + brand + ';color:' + on + ';border:0;border-radius:50%;width:44px;height:44px;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;transition:transform .15s}' +
      '.send:hover{transform:scale(1.06)}.send svg{width:20px;height:20px}' +
      '.send:disabled,textarea:disabled,.att:disabled{opacity:.45;cursor:default;transform:none}' +
      '.att{flex:none;background:transparent;border:0;color:#6b7580;width:36px;height:44px;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0;border-radius:10px}' +
      '.att:hover{color:' + ink + '}.att svg{width:22px;height:22px}' +
      '.thumbs{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}' +
      '.thumbs img{display:block;width:84px;height:84px;object-fit:cover;border-radius:10px}' +
      '.thumbs img:only-child{width:180px;height:auto;max-height:200px}' +
      '.pend{display:none;gap:8px;padding:10px 12px 0;background:#fff;border-top:1px solid #eceef1;flex-wrap:wrap}' +
      '.pend.on{display:flex}' +
      '.pend .p{position:relative}.pend img{width:56px;height:56px;object-fit:cover;border-radius:10px;display:block}' +
      '.pend button{position:absolute;top:-6px;right:-6px;width:22px;height:22px;border-radius:50%;border:2px solid #fff;background:#1f2328;color:#fff;font-size:13px;line-height:1;cursor:pointer;padding:0}' +
      '.hint{width:100%;font-size:12.5px;color:#9a6700;display:none}.hint.on{display:block}' +
      '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}' +
      '.foot{font-size:11.5px;color:#5b6670;text-align:center;padding:0 10px 9px;background:#fff}' +
      '.foot a{color:#5b6670}' +
      '@media (max-width:480px){' +
      '.panel{right:0;bottom:0;left:0;top:0;width:100%;height:100%;height:100dvh;border-radius:0}' +
      '.panel.open ~ .bubble,.panel.open ~ .teaser{display:none}' +
      '.bubble{right:16px;bottom:16px}.teaser{right:16px;bottom:90px;max-width:calc(100vw - 32px)}}' +
      '@media (prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}'
    );
  }

  var CHAT_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/></svg>';
  var CLOSE_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M6 6l12 12M18 6L6 18"/></svg>';
  var CLIP_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg>';
  var SEND_ICON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M5 12h14M13 6l6 6-6 6"/></svg>';

  // ---------- build the widget ----------
  function build() {
    var host = el('div', { id: 'quotebot-widget' });
    document.body.appendChild(host);
    var root = host.attachShadow({ mode: 'open' });

    var style = el('style');
    style.textContent = css(cfg.brandColor);
    root.appendChild(style);

    var panel = el('div', { class: 'panel', role: 'dialog', 'aria-label': cfg.businessName, lang: lang, id: 'qb-panel' });
    var head = el('div', { class: 'head' });
    var av = el('div', { class: 'av', 'aria-hidden': 'true' }, initials(cfg.businessName));
    av.appendChild(el('span', { class: 'dot' }));
    var title = el('div', { class: 't' });
    title.appendChild(el('div', { class: 'n' }, cfg.businessName));
    title.appendChild(el('div', { class: 's' }, t.online));
    var x = el('button', { class: 'x', type: 'button', 'aria-label': t.close });
    x.innerHTML = CLOSE_ICON; // fixed icon, no outside text
    head.appendChild(av);
    head.appendChild(title);
    head.appendChild(x);

    var msgs = el('div', { class: 'msgs', 'aria-live': 'polite' });

    var form = el('form');
    var input = el('textarea', { rows: '1', maxlength: String(MAX_LEN), placeholder: t.placeholder, 'aria-label': t.placeholder });
    var send = el('button', { class: 'send', type: 'submit', 'aria-label': t.send });
    send.innerHTML = SEND_ICON;
    var att = null;
    if (cfg.photos) {
      att = el('button', { class: 'att', type: 'button', 'aria-label': t.attach, title: t.attach });
      att.innerHTML = CLIP_ICON;
      var file = el('input', { type: 'file', accept: 'image/*', multiple: 'multiple', class: 'sr', tabindex: '-1', 'aria-hidden': 'true' });
      att.addEventListener('click', function () { if (!busy) file.click(); });
      file.addEventListener('change', function () {
        var list = Array.prototype.slice.call(file.files || []);
        file.value = '';
        addPending(list);
      });
      form.appendChild(att);
      form.appendChild(file);
    }
    form.appendChild(input);
    form.appendChild(send);

    var foot = el('div', { class: 'foot' });
    foot.appendChild(document.createTextNode(t.ai + ' · '));
    foot.appendChild(el('a', { href: cfg.privacyPolicyUrl, target: '_blank', rel: 'noopener noreferrer' }, t.privacy));

    var pend = el('div', { class: 'pend' });
    var hint = el('div', { class: 'hint' }, t.photoNeedsText);

    panel.appendChild(head);
    panel.appendChild(msgs);
    panel.appendChild(pend);
    panel.appendChild(form);
    panel.appendChild(foot);

    var bubble = el('button', { class: 'bubble', type: 'button', 'aria-label': t.open, 'aria-expanded': 'false', 'aria-controls': 'qb-panel' });
    bubble.innerHTML = CHAT_ICON;
    var dot = el('span', { class: 'dot' });
    bubble.appendChild(dot);

    // Greeting pop-up: one button opens the chat, a separate one closes the pop-up (no nested buttons).
    var teaser = el('div', { class: 'teaser' });
    var topen = el('button', { class: 'topen', type: 'button' });
    topen.appendChild(el('b', null, cfg.businessName));
    topen.appendChild(document.createTextNode(t.teaser));
    teaser.appendChild(topen);
    var tx = el('button', { class: 'tx', type: 'button', 'aria-label': t.close }, '×');
    teaser.appendChild(tx);

    root.appendChild(panel);
    root.appendChild(teaser);
    root.appendChild(bubble);

    els = { root: root, panel: panel, msgs: msgs, input: input, send: send, att: att, pend: pend, hint: hint, bubble: bubble, dot: dot, teaser: teaser };

    bubble.addEventListener('click', function () {
      state.open ? close() : open();
    });
    x.addEventListener('click', close);
    topen.addEventListener('click', function () {
      open();
    });
    tx.addEventListener('click', function () {
      hideTeaser(true);
      els.bubble.focus();
    });
    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close();
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      submit();
    });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        submit();
      }
    });
    input.addEventListener('input', grow);

    renderAll();
    if (state.open) open(true);
    else if (!state.teaserClosed && state.messages.length === 0) {
      setTimeout(function () {
        if (!state.open && !state.teaserClosed) els.teaser.classList.add('show');
      }, TEASER_DELAY_MS);
    }
  }

  function hideTeaser(forever) {
    els.teaser.classList.remove('show');
    if (forever) {
      state.teaserClosed = true;
      save();
    }
  }

  function grow() {
    els.input.style.height = 'auto';
    els.input.style.height = Math.min(els.input.scrollHeight, 110) + 'px';
  }

  function open(noFocus) {
    state.open = true;
    hideTeaser(true);
    save();
    els.panel.classList.add('open');
    els.bubble.innerHTML = CLOSE_ICON;
    els.bubble.setAttribute('aria-label', t.close);
    els.bubble.setAttribute('aria-expanded', 'true');
    scrollDown();
    if (!noFocus && window.innerWidth > 480) setTimeout(function () { els.input.focus(); }, 50);
  }
  function close() {
    // Keyboard users go back to the chat button (instead of losing their place on the page).
    var focusWasInside = els.panel.contains(els.root.activeElement);
    state.open = false;
    save();
    els.panel.classList.remove('open');
    els.bubble.innerHTML = CHAT_ICON;
    els.bubble.appendChild(els.dot);
    els.bubble.setAttribute('aria-label', t.open);
    els.bubble.setAttribute('aria-expanded', 'false');
    if (focusWasInside) els.bubble.focus();
  }

  // ---------- messages ----------
  function addBubble(role, text, thumbs) {
    var m = el('div', { class: 'm ' + (role === 'user' ? 'user' : 'bot') });
    var ok = (thumbs || []).filter(function (x) { return /^data:image\/jpeg;base64,/.test(x); });
    if (ok.length) {
      var box = el('div', { class: 'thumbs' });
      ok.forEach(function (x) { box.appendChild(el('img', { src: x, alt: '' })); });
      m.appendChild(box);
    }
    appendLinked(m, text);
    els.msgs.appendChild(m);
    return m;
  }
  function addNote(text) {
    els.msgs.appendChild(el('div', { class: 'note' }, text));
  }
  // Ready-made questions, shown only before the customer has written anything.
  function addChips() {
    var custom = cfg.quickReplies && cfg.quickReplies[lang];
    var list = Array.isArray(custom) && custom.length ? custom : t.chips;
    var box = el('div', { class: 'chips' });
    list.slice(0, 4).forEach(function (q) {
      var b = el('button', { class: 'chip', type: 'button' }, q);
      b.addEventListener('click', function () {
        if (busy) return;
        els.input.value = q;
        submit();
      });
      box.appendChild(b);
    });
    els.msgs.appendChild(box);
  }
  function renderAll() {
    els.msgs.textContent = '';
    var greeting = (cfg.greeting && (cfg.greeting[lang] || cfg.greeting[cfg.defaultLanguage] || cfg.greeting.fi)) || '';
    if (greeting) addBubble('bot', greeting);
    if (state.messages.length === 0) addChips();
    state.messages.forEach(function (m) {
      addBubble(m.role, m.shown || m.content, m.thumbs || (m.thumb ? [m.thumb] : null));
      if (m.quoteSent) addNote(t.quoteSent);
    });
    updateLimit();
    scrollDown();
  }
  function scrollDown() {
    els.msgs.scrollTop = els.msgs.scrollHeight;
  }
  function userCount() {
    return state.messages.filter(function (m) { return m.role === 'user'; }).length;
  }
  function updateLimit() {
    var full = userCount() >= MAX_USER_MESSAGES;
    els.input.disabled = full || busy;
    els.send.disabled = full || busy;
    if (els.att) els.att.disabled = full || busy || photoCount() + pending.length >= MAX_PHOTOS;
    if (full && !els.msgs.querySelector('.limit')) {
      var m = el('div', { class: 'm bot limit' });
      appendLinked(m, t.limit + contactText());
      els.msgs.appendChild(m);
    }
  }
  function showTyping() {
    var d = el('div', { class: 'typing', role: 'status', 'aria-label': t.typing });
    d.appendChild(el('i'));
    d.appendChild(el('i'));
    d.appendChild(el('i'));
    els.msgs.appendChild(d);
    scrollDown();
    return d;
  }

  // ---------- sending ----------
  // Sends the typed text, together with any photos waiting above the text box.
  function submit() {
    var text = els.input.value.trim();
    if (!text) {
      if (pending.length) { els.hint.classList.add('on'); els.input.focus(); }
      return;
    }
    if (busy || userCount() >= MAX_USER_MESSAGES) return;
    text = text.slice(0, MAX_LEN - 40);
    els.input.value = '';
    grow();
    els.hint.classList.remove('on');

    var chips = els.msgs.querySelector('.chips');
    if (chips) chips.remove();

    var photos = pending.slice();
    pending = [];
    renderPending();
    var thumbs = photos.map(function (p) { return p.thumb; });
    var shownBubble = addBubble('user', text, thumbs);
    busy = true;
    updateLimit();
    scrollDown();

    uploadAll(photos).then(function (okCount) {
      if (okCount < photos.length) addBubble('assistant', t.photoError);
      // The AI gets the text plus a short note about the photos (it cannot see them).
      var content = okCount ? text + '\n\n' + t.photosAttached.replace('{n}', okCount) : text;
      var msg = { role: 'user', content: content, shown: text };
      if (okCount) msg.thumbs = thumbs.slice(0, okCount);
      state.messages.push(msg);
      save();
      askBot();
    });
    void shownBubble;
  }

  function uploadAll(photos) {
    var ok = 0;
    return photos.reduce(function (chain, p) {
      return chain.then(function () {
        return fetch(server + '/api/photo/' + encodeURIComponent(clientId), {
          method: 'POST',
          headers: { 'Content-Type': 'image/jpeg', 'X-Conversation-Id': state.id },
          body: p.blob,
        }).then(function (res) { if (res.ok) ok++; }, function () {});
      });
    }, Promise.resolve()).then(function () { return ok; });
  }

  function askBot() {
    var typing = showTyping();

    var history = state.messages.map(function (m) {
      return { role: m.role, content: m.content };
    });

    fetch(server + '/api/chat/' + encodeURIComponent(clientId), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ conversationId: state.id, messages: history }),
    })
      .then(function (r) {
        return r.json().catch(function () { return {}; });
      })
      .then(function (data) {
        finish(data && data.reply ? data.reply : t.error + contactText(), !!(data && data.quoteSubmitted));
      })
      .catch(function () {
        finish(t.error + contactText(), false);
      });

    function finish(reply, quoteSent) {
      typing.remove();
      // Always store a bot reply, so the conversation stays in the right order.
      state.messages.push({ role: 'assistant', content: reply, quoteSent: quoteSent || undefined });
      save();
      addBubble('assistant', reply);
      if (quoteSent) addNote(t.quoteSent);
      busy = false;
      updateLimit();
      scrollDown();
      if (window.innerWidth > 480) els.input.focus();
    }
  }

  // ---------- photos ----------
  // The photo is made smaller on the customer's own device (max 1600 px, JPEG).
  // Redrawing it also removes hidden data such as the GPS location.
  function toJpeg(fileObj, max, quality) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(fileObj);
      var img = new Image();
      img.onload = function () {
        var scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        c.toBlob(function (b) { b ? resolve({ blob: b, canvas: c }) : reject(new Error('encode')); }, 'image/jpeg', quality);
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('decode')); };
      img.src = url;
    });
  }
  function thumbFrom(canvas) {
    var s = Math.min(1, 240 / Math.max(canvas.width, canvas.height));
    var c = document.createElement('canvas');
    c.width = Math.round(canvas.width * s);
    c.height = Math.round(canvas.height * s);
    c.getContext('2d').drawImage(canvas, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.7);
  }
  function photoCount() {
    return state.messages.reduce(function (n, m) { return n + (m.thumbs ? m.thumbs.length : m.thumb ? 1 : 0); }, 0);
  }
  // Photos picked with 📎 wait above the text box until the customer writes a message.
  var pending = [];
  function addPending(files) {
    var room = MAX_PHOTOS - photoCount() - pending.length;
    if (files.length > room) { addBubble('assistant', t.photoLimit); scrollDown(); }
    files.slice(0, Math.max(0, room)).forEach(function (f) {
      toJpeg(f, 1600, 0.82)
        .then(function (r) {
          pending.push({ blob: r.blob, thumb: thumbFrom(r.canvas) });
          renderPending();
        })
        .catch(function () { addBubble('assistant', t.photoError); scrollDown(); });
    });
  }
  function renderPending() {
    var box = els.pend;
    box.textContent = '';
    pending.forEach(function (p, i) {
      var wrap = el('div', { class: 'p' });
      wrap.appendChild(el('img', { src: p.thumb, alt: '' }));
      var x = el('button', { type: 'button', 'aria-label': t.removePhoto }, '×');
      x.addEventListener('click', function () { pending.splice(i, 1); renderPending(); });
      wrap.appendChild(x);
      box.appendChild(wrap);
    });
    box.appendChild(els.hint);
    box.classList.toggle('on', pending.length > 0);
    if (!pending.length) els.hint.classList.remove('on');
    updateLimit();
  }

  // ---------- start ----------
  function start() {
    fetch(server + '/api/config/' + encodeURIComponent(clientId))
      .then(function (r) {
        if (!r.ok) throw new Error('config ' + r.status);
        return r.json();
      })
      .then(function (c) {
        cfg = c;
        lang = pickLanguage(c);
        t = TEXT[lang] || TEXT.fi;
        build();
      })
      .catch(function (e) {
        // If this website isn't allowed, or the client id is wrong, show nothing.
        if (window.console) console.warn('[QuoteBot] chat not loaded:', e.message);
      });
  }

  window.QuoteBot = {
    open: function () { if (els.panel) open(); },
    close: function () { if (els.panel) close(); },
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
