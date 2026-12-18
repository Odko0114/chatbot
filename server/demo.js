// Builds the demo page: a modern, believable website for a business, with the
// chat widget on it. Everything comes from the client's config.json and info.md,
// so every new client automatically gets a demo page at /demo/<client-id>.
// No outside fonts or images are loaded (nothing is sent to Google etc.).

function esc(text) {
  return String(text ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Splits info.md into its "## " sections: { "Palvelut ja hinnat": "text...", ... }
function sections(markdown) {
  const out = {};
  let current = '_intro';
  for (const line of markdown.split('\n')) {
    const m = line.match(/^##\s+(.+)/);
    if (m && !line.startsWith('###')) {
      current = m[1].trim();
      out[current] = '';
    } else {
      out[current] = (out[current] || '') + line + '\n';
    }
  }
  return out;
}

function findSection(all, ...names) {
  const key = Object.keys(all).find((k) => names.some((n) => k.toLowerCase().startsWith(n)));
  return key ? all[key] : '';
}

function bullets(text) {
  return text
    .split('\n')
    .filter((l) => /^\s*-\s+/.test(l))
    .map((l) => l.replace(/^\s*-\s+/, '').trim());
}

function firstParagraph(text) {
  return (
    text
      .split('\n')
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#') && !l.startsWith('-') && !l.startsWith('**')) || ''
  );
}

// Services = the "### " headings inside the services section, with their first bullet.
function services(text) {
  return text
    .split(/^###\s+/m)
    .slice(1)
    .map((block) => {
      const [title, ...rest] = block.split('\n');
      return { title: title.trim(), line: bullets(rest.join('\n'))[0] || '' };
    })
    .filter((s) => s.title && !/^emme tee|^we don/i.test(s.title));
}

// Picks a simple icon for a service, based on words in its name.
const ICONS = {
  sparkle: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  box: '<path d="M3 7l9-4 9 4-9 4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/>',
  window: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M12 3v18M4 12h16"/>',
  building: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1"/>',
  brush: '<path d="M18 3l3 3-9 9-3-3z"/><path d="M9 12c-3 0-5 2-5 5 0 1-.5 2-1 3 3 0 7-1 8-4"/>',
  hammer: '<path d="M14 6l4 4"/><path d="M5 19l9-9"/><path d="M12 4l3-1 6 6-1 3-3-3-2 2-3-3 2-2z"/>',
  check: '<path d="M5 12l4 4 10-10"/>',
  bath: '<path d="M4 12h16v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path d="M6 12V6a2 2 0 0 1 4 0"/><path d="M7 19l-1 2M17 19l1 2"/>',
  flame: '<path d="M12 3c1 3 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-5 1-8.5z"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  tiles: '<rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="4" width="7" height="7" rx="1"/><rect x="4" y="13" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/>',
};
function iconFor(title) {
  const t = title.toLowerCase();
  if (/kylpy|bath/.test(t)) return ICONS.bath;
  if (/sauna/.test(t)) return ICONS.flame;
  if (/wc|vesi|water/.test(t)) return ICONS.drop;
  if (/laatoi|kaakel|tile/.test(t)) return ICONS.tiles;
  if (/ikkun|window/.test(t)) return ICONS.window;
  if (/muutto|move/.test(t)) return ICONS.box;
  if (/toimisto|porras|office/.test(t)) return ICONS.building;
  if (/maala|paint/.test(t)) return ICONS.brush;
  if (/remont|korja|renov|asennus/.test(t)) return ICONS.hammer;
  if (/koti|home|talo/.test(t)) return ICONS.home;
  if (/siivo|clean|pesu/.test(t)) return ICONS.sparkle;
  return ICONS.check;
}
function svg(paths, size = 24) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

function initials(name) {
  const words = String(name).replace(/\b(oy|ab|ky|tmi|ltd|oyj)\b\.?/gi, '').trim().split(/\s+/);
  return ((words[0] || '')[0] || '').toUpperCase() + ((words[1] || '')[0] || '').toUpperCase();
}

// The first 1–2 sentences of a text, so the hero text stays short.
function shortText(text, max = 170) {
  const sentences = text.match(/[^.!?]+[.!?]+/g) || [text];
  let out = '';
  for (const s of sentences) {
    if ((out + s).length > max && out) break;
    out += s;
  }
  return out.trim();
}

// A picture can be a file in the client's folder ("hero.jpg") or a full https:// link.
function assetUrl(clientId, name) {
  if (!name) return '';
  if (/^https:\/\//i.test(name)) return name;
  if (/^[a-z0-9_-]{1,60}\.(jpe?g|png|webp)$/i.test(name)) return `/client-assets/${clientId}/${name}`;
  return '';
}

// Accessibility: readable colours for any brand colour (also very light ones like yellow).
function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].reduce((sum, c, i) => {
    c /= 255;
    c = c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    return sum + c * [0.2126, 0.7152, 0.0722][i];
  }, 0);
}
function darken(hex, amount) {
  const n = parseInt(hex.slice(1), 16);
  const f = 1 - amount;
  return '#' + [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * f).toString(16).padStart(2, '0')).join('');
}
// Brand colour dark enough for white text on it / for text on white or light grey (contrast 5:1, a safety margin over 4.5).
function brandInk(hex) {
  let h = hex;
  for (let i = 0; i < 20 && 1.05 / (luminance(h) + 0.05) < 5; i++) h = darken(h, 0.1);
  return h;
}
// Black or white text on the brand colour, whichever reads better.
function textOn(hex) {
  const L = luminance(hex);
  return (L + 0.05) / 0.05 > 1.05 / (L + 0.05) ? '#111111' : '#ffffff';
}

function renderDemoPage(client, { fromEmail = false } = {}) {
  const c = client.config;
  const demo = c.demo || {};
  const all = sections(client.info);
  const intro = demo.intro && !/^FILL IN/i.test(demo.intro) ? demo.intro : shortText(firstParagraph(all._intro || ''));
  const heroImage = assetUrl(client.id, demo.heroImage);
  const logo = assetUrl(client.id, demo.logo);
  // Optional photo gallery: [{ "image": "work-1.jpg", "caption": "..." }]
  const gallery = (Array.isArray(demo.gallery) ? demo.gallery : [])
    .map((g) => ({ src: assetUrl(client.id, g.image), caption: g.caption || '' }))
    .filter((g) => g.src)
    .slice(0, 3);
  // Optional "about us" block: { "image": "team.jpg", "title": "...", "text": "..." }
  const about = demo.about && demo.about.text ? { ...demo.about, src: assetUrl(client.id, demo.about.image) } : null;
  const serviceList = services(findSection(all, 'palvelut', 'services'));
  const areaText = findSection(all, 'toiminta-alue', 'area');
  const area = firstParagraph(areaText) || bullets(areaText)[0] || '';
  const hours = bullets(findSection(all, 'aukioloajat', 'opening'));
  const highlights = (Array.isArray(demo.highlights) ? demo.highlights : []).filter((h) => h && !/^FILL IN/i.test(h)).slice(0, 4);
  const color = c.brandColor;
  const phoneHref = (c.contact.phone || '').replace(/[^\d+]/g, '');
  const openChat = 'onclick="window.QuoteBot && window.QuoteBot.open()"';
  const priceCard = (cls) =>
    serviceList.length
      ? `<div class="${cls}">
    <h2 class="ct">Hinnat lyhyesti</h2>
    <p class="sub">Tarkka hinta-arvio chatissa minuuteissa.</p>
    ${(Array.isArray(demo.priceCard) && demo.priceCard.length
      ? demo.priceCard.map((r) => ({ title: r.label, line: r.price }))
      : serviceList.filter((s) => s.line)
    )
      .slice(0, 4)
      .map((s) => {
        const price = s.line.replace(/\s*\(.*?\)/g, '').trim(); // drop long notes in brackets
        return `<div class="price-row"><b>${esc(s.title)}</b><span>${esc(price)}</span></div>`;
      })
      .join('')}
    <button class="btn btn-primary" type="button" ${openChat}>Kysy hinta</button>
  </div>`
      : '';

  return `<!doctype html>
<html lang="fi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${esc(c.businessName)}${demo.tagline ? ' – ' + esc(demo.tagline) : ''}</title>
<style>
  :root { --brand: ${color}; --brandink: ${brandInk(color)}; --onbrand: ${textOn(color)}; --ink: #14201b; --muted: #5b6770; --line: #e7ebee; --soft: #f5f8f7; }
  * { box-sizing: border-box; }
  html { scroll-behavior: smooth; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: var(--ink); background: #fff; line-height: 1.6; -webkit-font-smoothing: antialiased; }
  a { color: inherit; }
  .wrap { max-width: 1120px; margin: 0 auto; padding: 0 24px; }
  .btn { display: inline-flex; align-items: center; gap: 8px; padding: 13px 22px; border-radius: 999px; font-weight: 650; font-size: 15.5px; text-decoration: none; border: 0; cursor: pointer; font-family: inherit; transition: transform .15s ease, box-shadow .15s ease; }
  .btn:hover { transform: translateY(-1px); }
  .btn-primary { background: var(--brand); color: var(--onbrand); box-shadow: 0 8px 22px color-mix(in srgb, var(--brand) 35%, transparent); }
  .btn-ghost { background: #fff; color: var(--ink); border: 1.5px solid var(--line); }

  /* header */
  header.top { position: sticky; top: 0; z-index: 10; background: rgba(255,255,255,.88); backdrop-filter: saturate(1.4) blur(10px); border-bottom: 1px solid var(--line); }
  header.top .wrap { display: flex; align-items: center; justify-content: space-between; height: 72px; gap: 20px; }
  .logo { display: flex; align-items: center; gap: 10px; font-weight: 750; font-size: 18px; text-decoration: none; letter-spacing: -.2px; }
  .logo span.mark { width: 38px; height: 38px; border-radius: 11px; background: linear-gradient(140deg, var(--brandink), color-mix(in srgb, var(--brandink) 70%, #000)); color: #fff; display: grid; place-items: center; font-size: 14px; letter-spacing: .5px; }
  nav { display: flex; align-items: center; gap: 26px; font-size: 15px; }
  nav a { text-decoration: none; color: var(--muted); font-weight: 500; }
  nav a:hover { color: var(--ink); }
  nav .btn { padding: 10px 18px; font-size: 14.5px; }

  /* hero */
  .hero { position: relative; overflow: hidden; background: linear-gradient(180deg, color-mix(in srgb, var(--brand) 9%, #fff), #fff 85%); padding: 84px 0 96px; }
  .hero::before, .hero::after { content: ""; position: absolute; border-radius: 50%; filter: blur(70px); opacity: .35; z-index: 0; }
  .hero::before { width: 460px; height: 460px; background: var(--brand); top: -180px; right: -120px; }
  .hero::after { width: 320px; height: 320px; background: color-mix(in srgb, var(--brand) 40%, #7dd3fc); bottom: -160px; left: -100px; opacity: .22; }
  .hero .wrap { position: relative; z-index: 1; display: grid; grid-template-columns: 1.15fr .85fr; gap: 56px; align-items: center; }
  .eyebrow { display: inline-flex; align-items: center; gap: 8px; background: #fff; border: 1px solid var(--line); border-radius: 999px; padding: 6px 14px; font-size: 13.5px; font-weight: 600; color: var(--muted); }
  .eyebrow i { width: 8px; height: 8px; border-radius: 50%; background: #22c55e; box-shadow: 0 0 0 4px #22c55e22; }
  .hero h1 { font-size: clamp(34px, 4.6vw, 54px); line-height: 1.07; letter-spacing: -1.2px; margin: 18px 0 18px; font-weight: 800; }
  .hero p.lead { font-size: 18.5px; color: var(--muted); max-width: 560px; margin: 0 0 30px; }
  .cta-row { display: flex; flex-wrap: wrap; gap: 12px; }
  .ticks { display: flex; flex-wrap: wrap; gap: 10px 22px; margin: 30px 0 0; padding: 0; list-style: none; font-size: 14.5px; font-weight: 550; }
  .ticks li { display: flex; align-items: center; gap: 8px; }
  .ticks svg { color: var(--brandink); flex: none; }
  .card { background: #fff; border: 1px solid var(--line); border-radius: 22px; box-shadow: 0 24px 60px rgba(16,24,40,.12); padding: 26px; }
  .card .ct { margin: 0 0 4px; font-size: 18px; letter-spacing: 0; }
  .card .sub { color: var(--muted); font-size: 14px; margin: 0 0 16px; }
  .price-row { display: flex; justify-content: space-between; gap: 16px; padding: 13px 0; border-top: 1px solid var(--line); font-size: 15px; }
  .price-row b { font-weight: 650; }
  .price-row span { color: var(--muted); text-align: right; }
  .card .btn { width: 100%; justify-content: center; margin-top: 18px; }
  .visual { position: relative; }
  .photo { display: block; width: 100%; height: 500px; object-fit: cover; border-radius: 26px; box-shadow: 0 30px 70px rgba(16,24,40,.18); }
  .card.float { position: absolute; left: -48px; bottom: -36px; width: min(340px, 92%); padding: 22px; }
  .card.float .price-row { padding: 10px 0; font-size: 14px; }
  .logo img { height: 46px; width: auto; display: block; }

  /* sections */
  section { padding: 92px 0; }
  .kicker { color: var(--brandink); font-weight: 700; font-size: 13.5px; letter-spacing: 1.2px; text-transform: uppercase; margin: 0 0 8px; }
  h2 { font-size: clamp(28px, 3.2vw, 38px); line-height: 1.15; letter-spacing: -.7px; margin: 0 0 14px; font-weight: 780; }
  .section-lead { color: var(--muted); font-size: 17px; max-width: 620px; margin: 0 0 44px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 18px; }
  .svc { border: 1px solid var(--line); border-radius: 18px; padding: 26px; background: #fff; transition: transform .2s ease, box-shadow .2s ease, border-color .2s ease; }
  .svc:hover { transform: translateY(-3px); box-shadow: 0 16px 40px rgba(16,24,40,.08); border-color: color-mix(in srgb, var(--brand) 35%, var(--line)); }
  .ico { width: 48px; height: 48px; border-radius: 14px; display: grid; place-items: center; background: color-mix(in srgb, var(--brand) 12%, #fff); color: var(--brandink); margin-bottom: 16px; }
  .svc h3 { margin: 0 0 6px; font-size: 18px; letter-spacing: -.2px; }
  .svc p { margin: 0; color: var(--muted); font-size: 15px; }

  .gallery { display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; }
  .gallery figure { margin: 0; border-radius: 18px; overflow: hidden; background: #fff; border: 1px solid var(--line); }
  .gallery img { display: block; width: 100%; height: 320px; object-fit: cover; transition: transform .4s ease; }
  .gallery figure:hover img { transform: scale(1.04); }
  .gallery figcaption { padding: 14px 18px; font-size: 14.5px; color: var(--muted); }
  .gallery figcaption b { display: block; color: var(--ink); font-size: 15.5px; }
  .about .wrap { display: grid; grid-template-columns: 1fr 1fr; gap: 56px; align-items: center; }
  .about img { width: 100%; height: 420px; object-fit: cover; border-radius: 24px; display: block; }
  .about p { color: var(--muted); font-size: 17px; }
  .steps { background: var(--soft); }
  .steps .grid { grid-template-columns: repeat(3, 1fr); }
  .step { background: #fff; border-radius: 18px; padding: 28px; border: 1px solid var(--line); }
  .num { width: 36px; height: 36px; border-radius: 50%; background: var(--brandink); color: #fff; display: grid; place-items: center; font-weight: 750; margin-bottom: 14px; }
  .step h3 { margin: 0 0 6px; font-size: 18px; }
  .step p { margin: 0; color: var(--muted); font-size: 15px; }

  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 18px; }
  .info-card { border: 1px solid var(--line); border-radius: 18px; padding: 28px; }
  .info-card h3 { display: flex; align-items: center; gap: 10px; margin: 0 0 10px; font-size: 18px; }
  .info-card h3 svg { color: var(--brandink); }
  .info-card p, .info-card li { color: var(--muted); font-size: 15.5px; }
  .info-card ul { margin: 0; padding-left: 18px; }

  .band { margin: 0 24px; border-radius: 28px; background: linear-gradient(135deg, var(--brandink), color-mix(in srgb, var(--brandink) 60%, #000)); color: #fff; padding: 64px 32px; text-align: center; }
  .band h2 { color: #fff; }
  .band p { opacity: .9; font-size: 17.5px; margin: 0 auto 28px; max-width: 560px; }
  .band .btn { background: #fff; color: var(--brandink); }

  .contact .wrap { display: grid; grid-template-columns: 1fr 1fr; gap: 40px; align-items: start; }
  .contact-list { list-style: none; padding: 0; margin: 0; display: grid; gap: 14px; font-size: 16px; }
  .contact-list li { display: flex; gap: 12px; align-items: center; }
  .contact-list .ico { width: 42px; height: 42px; margin: 0; border-radius: 12px; }
  .contact-list a { text-decoration: none; font-weight: 600; }

  footer { background: #0f1714; color: #b9c4bf; padding: 48px 0 120px; font-size: 14px; }
  footer .cols { display: grid; grid-template-columns: 1.3fr 1fr 1fr; gap: 32px; }
  footer b { color: #fff; display: block; margin-bottom: 8px; font-size: 15px; }
  footer a { text-decoration: none; }
  footer .legal { border-top: 1px solid #24302b; margin-top: 32px; padding-top: 18px; display: flex; justify-content: space-between; gap: 12px; flex-wrap: wrap; font-size: 13px; color: #7f8c86; }

  @media (max-width: 860px) {
    .gallery { grid-template-columns: 1fr; }
    .about .wrap { grid-template-columns: 1fr; gap: 28px; }
    .about img { height: 280px; }
    nav a:not(.btn) { display: none; }
    .hero { padding: 56px 0 72px; }
    .hero .wrap, .two, .contact .wrap { grid-template-columns: 1fr; gap: 36px; }
    .steps .grid { grid-template-columns: 1fr; }
    footer .cols { grid-template-columns: 1fr; gap: 22px; }
    .photo { height: 300px; }
    .card.float { position: relative; left: 0; bottom: 0; width: auto; margin: -70px 14px 0; }
    section { padding: 68px 0; }
    .band { margin: 0 16px; padding: 48px 22px; }
  }
</style>
</head>
<body>
${
  fromEmail && demo.isFictional
    ? `<div role="note" style="background:#fff4d6;color:#3d2c00;padding:12px 16px;text-align:center;font-size:15.5px;line-height:1.45">👋 <b>Tämä on kuvitteellinen esimerkkiyritys.</b> Kokeile chat-avustajaa oikeassa alakulmassa: kysy vaikka hintaa tai pyydä tarjous.</div>`
    : ''
}
<header class="top"><div class="wrap">
  <a class="logo" href="#">${logo ? `<img src="${esc(logo)}" alt="${esc(c.businessName)}">` : `<span class="mark">${esc(initials(c.businessName))}</span>${esc(c.businessName)}`}</a>
  <nav>
    <a href="#palvelut">Palvelut</a><a href="#miten">Näin se toimii</a><a href="#yhteys">Yhteystiedot</a>
    <button class="btn btn-primary" type="button" ${openChat}>Pyydä tarjous</button>
  </nav>
</div></header>
<main>
<div class="hero"><div class="wrap">
  <div>
    <span class="eyebrow"><i></i>Vastaamme heti chatissa – myös iltaisin</span>
    <h1>${esc(demo.tagline || c.businessName)}</h1>
    <p class="lead">${esc(intro)}</p>
    <div class="cta-row">
      <button class="btn btn-primary" type="button" ${openChat}>${svg('<path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>', 18)}Pyydä tarjous chatissa</button>
      ${c.contact.phone ? `<a class="btn btn-ghost" href="tel:${esc(phoneHref)}">${svg('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>', 17)}${esc(c.contact.phone)}</a>` : ''}
    </div>
    ${highlights.length ? `<ul class="ticks">${highlights.map((h) => `<li>${svg(ICONS.check, 18)}${esc(h)}</li>`).join('')}</ul>` : ''}
  </div>
  ${heroImage ? `<div class="visual"><img class="photo" src="${esc(heroImage)}" alt="">${priceCard('card float')}</div>` : priceCard('card')}
</div></div>

<section id="palvelut"><div class="wrap">
  <p class="kicker">Palvelut</p>
  <h2>Mitä teemme</h2>
  <p class="section-lead">Kysy mistä tahansa palvelusta chatissa – saat vastauksen heti, myös iltaisin ja viikonloppuisin.</p>
  <div class="grid" style="grid-template-columns: repeat(auto-fill, minmax(${serviceList.length === 4 ? 220 : 300}px, 1fr))">
    ${serviceList
      .map((s) => `<div class="svc"><div class="ico">${svg(iconFor(s.title))}</div><h3>${esc(s.title)}</h3><p>${esc(s.line.replace(/\s*\(.*?\)/g, '').trim())}</p></div>`)
      .join('\n    ')}
  </div>
</div></section>

${
  gallery.length
    ? `<section class="steps" style="padding-bottom:92px"><div class="wrap">
  <p class="kicker">Referenssit</p>
  <h2>Viimeisimmät työmme</h2>
  <p class="section-lead">Jokainen remontti suunnitellaan asiakkaan toiveiden ja tilan mukaan.</p>
  <div class="gallery">
    ${gallery
      .map((g) => {
        const [title, ...rest] = g.caption.split(' – ');
        return `<figure><img src="${esc(g.src)}" alt="${esc(g.caption)}" loading="lazy"><figcaption><b>${esc(title)}</b>${esc(rest.join(' – '))}</figcaption></figure>`;
      })
      .join('')}
  </div>
</div></section>`
    : ''
}
${
  about
    ? `<section class="about"><div class="wrap">
  ${about.src ? `<img src="${esc(about.src)}" alt="" loading="lazy">` : '<div></div>'}
  <div>
    <p class="kicker">Meistä</p>
    <h2>${esc(about.title || 'Meistä')}</h2>
    ${String(about.text)
      .split('\n')
      .filter(Boolean)
      .map((t) => `<p>${esc(t)}</p>`)
      .join('')}
  </div>
</div></section>`
    : ''
}
<section class="${gallery.length ? '' : 'steps'}" id="miten"><div class="wrap">
  <p class="kicker">Näin se toimii</p>
  <h2>Tarjous kolmessa vaiheessa</h2>
  <p class="section-lead">Ei jonottamista puhelimessa eikä odottelua sähköpostin kanssa.</p>
  <div class="grid">
    <div class="step"><div class="num">1</div><h3>Kerro tarpeesi</h3><p>Kirjoita chattiin, mitä haluat tehtävän ja missä. Vastaamme kysymyksiin heti.</p></div>
    <div class="step"><div class="num">2</div><h3>Saat tarjouksen</h3><p>Yrittäjä saa pyyntösi heti ja ottaa sinuun yhteyttä tarkan hinnan kanssa.</p></div>
    <div class="step"><div class="num">3</div><h3>Työ tehdään</h3><p>Sovitaan sinulle sopiva aika – ja hoidamme loput.</p></div>
  </div>
</div></section>

<section><div class="wrap two">
  <div class="info-card"><h3>${svg('<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>', 22)}Toiminta-alue</h3><p>${esc(area)}</p></div>
  <div class="info-card"><h3>${svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>', 22)}Aukioloajat</h3><ul>${hours.map((h) => `<li>${esc(h)}</li>`).join('')}</ul></div>
</div></section>

<div class="band">
  <h2>Saat hinta-arvion minuuteissa</h2>
  <p>Chat-avustajamme vastaa heti ja välittää tarjouspyyntösi suoraan yrittäjälle.</p>
  <button class="btn" type="button" ${openChat}>Aloita chat</button>
</div>

<section class="contact" id="yhteys"><div class="wrap">
  <div>
    <p class="kicker">Yhteystiedot</p>
    <h2>Ota yhteyttä</h2>
    <p class="section-lead" style="margin-bottom:0">Nopein tapa on chat oikeassa alakulmassa. Voit myös soittaa tai lähettää sähköpostia.</p>
  </div>
  <ul class="contact-list">
    ${c.contact.phone ? `<li><span class="ico">${svg('<path d="M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z"/>', 20)}</span><a href="tel:${esc(phoneHref)}">${esc(c.contact.phone)}</a></li>` : ''}
    ${c.contact.email ? `<li><span class="ico">${svg('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>', 20)}</span><a href="mailto:${esc(c.contact.email)}">${esc(c.contact.email)}</a></li>` : ''}
    ${demo.address ? `<li><span class="ico">${svg('<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>', 20)}</span><span>${esc(demo.address)}</span></li>` : ''}
  </ul>
</div></section>

</main>
<footer><div class="wrap">
  <div class="cols">
    <div><b>${esc(c.businessName)}</b>${esc(demo.tagline || '')}${demo.address ? `<br>${esc(demo.address)}` : ''}</div>
    <div><b>Yhteystiedot</b>${c.contact.phone ? `<a href="tel:${esc(phoneHref)}">${esc(c.contact.phone)}</a><br>` : ''}${c.contact.email ? `<a href="mailto:${esc(c.contact.email)}">${esc(c.contact.email)}</a>` : ''}</div>
    <div><b>Palvelut</b>${serviceList.slice(0, 4).map((s) => esc(s.title)).join('<br>')}</div>
  </div>
  <div class="legal">
    <span>© ${new Date().getFullYear()} ${esc(c.businessName)}${demo.businessId ? ` · Y-tunnus ${esc(demo.businessId)}` : ''}</span>
    <span>${demo.isFictional ? 'Demosivusto · kuvitteellinen yritys · ' : ''}<a href="${esc(c.privacyPolicyUrl)}">Tietosuojaseloste</a></span>
  </div>
</div></footer>

<script src="/widget.js" data-client="${esc(client.id)}" defer></script>
</body>
</html>`;
}

// The page with the "magic button" (a bookmark). Clicking the bookmark on any
// website adds this client's chat to the page in YOUR browser only.
function renderBookmarkletPage(client, serverUrl) {
  const c = client.config;
  const code =
    'javascript:(function(){' +
    'if(window.QuoteBot){window.QuoteBot.open();return}' +
    'var s=document.createElement("script");' +
    `s.src=${JSON.stringify(serverUrl + '/widget.js')};` +
    `s.setAttribute("data-client",${JSON.stringify(client.id)});` +
    's.onerror=function(){alert("This website blocks outside scripts, so the demo chat cannot be shown here. Use the demo page instead.")};' +
    's.onload=function(){setTimeout(function(){if(!document.getElementById("quotebot-widget"))' +
    'alert("The chat did not appear. Add "+location.hostname+" to allowedDomains in config.json of ' +
    client.id +
    ', then try again.")},3000)};' +
    'document.body.appendChild(s)})();';
  const domains = c.allowedDomains.map((d) => `<code>${esc(d)}</code>`).join(', ');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow"><title>Magic button – ${esc(c.businessName)}</title>
<style>
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", Roboto, Arial, sans-serif; background: #f5f7f6; color: #14201b; line-height: 1.6; }
  main { max-width: 680px; margin: 48px auto; padding: 0 20px; }
  h1 { font-size: 30px; line-height: 1.2; margin: 0 0 8px; }
  .lead { color: #5b6770; margin: 0 0 28px; font-size: 17px; }
  .drag { display: inline-block; background: ${esc(c.brandColor)}; color: #fff; text-decoration: none; font-weight: 700; padding: 14px 24px; border-radius: 999px; font-size: 17px; cursor: grab; box-shadow: 0 8px 22px rgba(0,0,0,.15); }
  ol { background: #fff; border: 1px solid #e3e8e6; border-radius: 16px; padding: 22px 22px 22px 44px; margin: 28px 0; }
  li { margin: 6px 0; }
  code { background: #eef2f0; padding: 2px 6px; border-radius: 6px; font-size: 14px; }
  .note { background: #fff8e6; border: 1px solid #f5d98a; border-radius: 12px; padding: 14px 18px; font-size: 15px; }
</style></head>
<body><main>
  <h1>Magic button: ${esc(c.businessName)}</h1>
  <p class="lead">Show this chat on the company's real website, for sales videos. Only your browser sees it.</p>
  <a class="drag" href="${esc(code)}" onclick="alert('Drag this button to your bookmarks bar, don\\'t click it here.');return false;">💬 ${esc(c.businessName)} chat</a>
  <ol>
    <li>Show your bookmarks bar: press <b>Cmd + Shift + B</b>.</li>
    <li><b>Drag</b> the green button above onto the bookmarks bar.</li>
    <li>Open the company's website, e.g. <code>${esc(c.allowedDomains[0] || '')}</code>.</li>
    <li>Click the new bookmark. The chat bubble appears in the bottom-right corner.</li>
  </ol>
  <p class="note"><b>Works on these websites:</b> ${domains}<br>
  To use it on another website, add that website to <code>allowedDomains</code> in <code>clients/${esc(client.id)}/config.json</code>.<br>
  Tip: for prospects, put <b>your own email</b> as <code>ownerEmail</code>, so test quote requests come to you.</p>
</main></body></html>`;
}

module.exports = { renderDemoPage, renderBookmarkletPage };
