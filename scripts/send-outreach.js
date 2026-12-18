// Automatic outreach: sends the first email to new companies from the project Gmail.
//   npm run outreach
// Runs every morning on GitHub after the lead finder (.github/workflows/leads.yml).
//
// Settings (GitHub secrets / workflow):
//   GMAIL_USER, GMAIL_APP_PASSWORD   the project Gmail and its app password
//   SENDER_NAME, SENDER_PHONE        signature under the email
//   OUTREACH_MODE  "test" (default): all emails go to GMAIL_USER itself, nothing is marked as sent
//                  "live": emails go to the companies (weekdays only)
//   OUTREACH_PER_DAY  max new companies per day (default 10; the workflow sets 15)
//
// Rules: one first email per company, and ONE reminder 7 days later if nobody answered. Never more.
// Never to companies that replied, said no, or bounced, or that a person is handling on the lead
// board (leads/status.json).
// Before sending, the inbox is checked for replies, "no thanks" answers and bounced emails.

const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');
const { ImapFlow } = require('imapflow');
const { simpleParser } = require('mailparser');
const { emailBody, followUpBody, SUBJECT } = require('../server/leads');

const FILE = process.env.LEADS_FILE || path.join(__dirname, '..', 'leads', 'leads.json');
const STATUS_FILE = process.env.LEADS_STATUS_FILE || path.join(__dirname, '..', 'leads', 'status.json');
const FOLLOW_UP_DAYS = 7; // one reminder, a week (5 weekdays) after the first email
const MODE = process.env.OUTREACH_MODE === 'live' ? 'live' : 'test';
const PER_DAY = Math.min(Number(process.env.OUTREACH_PER_DAY) || 10, 20);
const USER = (process.env.GMAIL_USER || '').trim();
const PASS = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '');
const NAME = (process.env.SENDER_NAME || '').trim();
const PHONE = (process.env.SENDER_PHONE || '').trim();

const NO_THANKS = /ei kiitos|eikiitos|ei kiinnosta|ei tarvetta|ei tarvita|ei halua|ei ole kiinnostun|emme ole kiinnostun|älkää|älä (enää )?(lähetä|ota)|poista|unsubscribe|\bstop\b|nej tack|inte intresserad|not interested|no thanks|remove (me|us)|do not (contact|email)/i;
// Angry answers / complaints: also "do not contact", but the user should look at them personally.
const COMPLAINT = /roskaposti|roskapostia|spämmi|\bspam\b|gdpr|tietosuoja|rekisteri|mistä (te )?(olette )?(saanut|saaneet|löysit|löysitte)|valitan|valitus|kuluttaja|häirintä|laiton|harass|report(ed)? (you|this)|illegal/i;
const AUTO_REPLY = /automaattinen vastaus|automaattivastaus|poissa toimistolta|out of office|automatic reply|autosvar|frånvaro/i;
// Addresses that are just examples on a website ("etunimi.sukunimi@firma.fi" = "firstname.lastname@"): never real.
const PLACEHOLDER = /^(etunimi|sukunimi|firstname|lastname|first\.last|nimi|name|yourname|example|test)([.@_-]|$)/i;
const usableEmail = (e) => !!e && !PLACEHOLDER.test(e) && !/@(example|test)\./i.test(e);
const FREE_MAIL = /^(gmail|googlemail|hotmail|outlook|live|yahoo|icloud|luukku|suomi24|elisanet|kolumbus|netikka|anvianet|msn)\./;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();

function load() {
  return JSON.parse(fs.readFileSync(FILE, 'utf8'));
}
function save(db) {
  fs.writeFileSync(FILE, JSON.stringify({ ...db, updated: now() }, null, 1) + '\n');
}

// 1) Read the inbox: who replied, who said no, which emails bounced.
// A reply is recognised (best first) by the email conversation itself (it answers our message),
// then by the sender's address, then by the sender's company domain. So it works even when the
// owner answers from another address.
const hostOf = (url) => {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
};

function buildIndex(db) {
  const idx = { byMessageId: new Map(), byEmail: new Map(), byDomain: new Map(), all: [] };
  for (const l of Object.values(db.companies)) {
    if (!l.emailedAt || !l.email) continue;
    idx.all.push(l);
    if (l.messageId) idx.byMessageId.set(l.messageId.toLowerCase(), l);
    idx.byEmail.set(l.email.toLowerCase(), l);
    for (const d of [l.email.split('@')[1].toLowerCase(), hostOf(l.finalUrl || l.website)]) {
      if (!d || FREE_MAIL.test(d)) continue; // many companies use gmail & co: a domain says nothing there
      idx.byDomain.set(d, [...(idx.byDomain.get(d) || []), l]);
    }
  }
  return idx;
}

function senderOf(parsed) {
  return (((parsed.from && parsed.from.value) || [])[0] || {}).address || '';
}

function matchLead(parsed, idx) {
  const refs = [].concat(parsed.inReplyTo || [], parsed.references || []).map((r) => String(r).trim().toLowerCase());
  for (const r of refs) if (idx.byMessageId.has(r)) return idx.byMessageId.get(r);
  const from = senderOf(parsed).toLowerCase();
  if (idx.byEmail.has(from)) return idx.byEmail.get(from);
  const same = idx.byDomain.get(from.split('@')[1] || '') || [];
  return same.length === 1 ? same[0] : null;
}

// The text of a reply without our quoted email (which itself contains "ei kiitos").
function replyText(parsed) {
  let t = String(parsed.text || '');
  const cut = t.search(/^(On .{5,160}wrote:|.{5,160}kirjoitti:|.{5,160}skrev:|-{2,}\s*(Original Message|Alkuperäinen viesti)|From:|Lähettäjä:)/im);
  if (cut > 0) t = t.slice(0, cut);
  return t
    .split(/\r?\n/)
    .filter((line) => !line.trim().startsWith('>'))
    .join('\n')
    .trim();
}

// What kind of failure a "delivery failed" mail describes:
//   address = the address doesn't exist   blocked = their mail server refused us (spam filter, policy)
//   full = mailbox full                   other = anything else
function bounceKind(text) {
  const t = text.toLowerCase();
  if (/5\.1\.[0-2]|5\.4\.1|dns error|nxdomain|servfail|mx lookup|no mx|name or service not known|user unknown|unknown user|no such user|address (couldn.t|could not|can.?t|cannot|not) be found|does not exist|doesn.t exist|mailbox (not found|unavailable|does not exist)|invalid (recipient|address)|recipient address rejected: user|osoitetta ei löydy|vastaanottajaa ei löydy|domain (not found|does not exist)|host or domain name not found/.test(t)) return 'address';
  if (/5\.7\.\d|blocked|block list|blocklist|blacklist|spam|unsolicited|reputation|rejected|policy|denied|not authori[sz]ed|not allowed|dmarc|spf|poliitt|estetty|hylätty|suspicious/.test(t)) return 'blocked';
  if (/5\.2\.2|mailbox full|over quota|quota exceeded/.test(t)) return 'full';
  return 'other';
}
// The server's own explanation, short ("550 5.1.1 The email account that you tried to reach does not exist").
function bounceReason(text) {
  const m = /(?:remote server (?:was|said)|diagnostic-code: smtp;|server said:|said:)\s*([\s\S]{0,260})/i.exec(text);
  return m ? m[1].replace(/\s+/g, ' ').trim().slice(0, 200) : '';
}
function isBounce(parsed, from) {
  const ct = parsed.headers.get('content-type');
  if (ct && /multipart\/report/i.test(ct.value || '') && /delivery-status/i.test((ct.params || {})['report-type'] || '')) return true;
  if (/mailer-daemon|postmaster/.test(from)) return true;
  return /undeliver|delivery (status notification|has failed|failure)|returned mail|mail delivery (failed|subsystem)|ei voitu toimittaa|toimitus.*(epäonnist|virhe)|palautunut|kunde inte levereras/i.test(parsed.subject || '');
}
const IS_DELAY = /\(delay\)|delayed|delivery incomplete|viive|viivästy|försenad/i;

// Handles one email from the inbox. Changes the lead and the counts. Returns what it was:
// 'own' | 'bounce' | 'delay' | 'auto' | 'unmatched' | 'reply'
function processMessage(parsed, rawText, idx, ownAddress, counts) {
  const from = senderOf(parsed).toLowerCase();
  if (!from || from === ownAddress) return 'own';
  if (isBounce(parsed, from)) {
    // "Delivery delayed" is only a warning: the server is still trying. Not a failure.
    if (IS_DELAY.test(parsed.subject || '')) return 'delay';
    const hay = `${rawText}\n${parsed.text || ''}`;
    const low = hay.toLowerCase();
    for (const l of idx.all) {
      // The failure notice contains our original message, so our Message-ID finds the right company
      // even when the notice names a different (forwarded) address.
      const mine = low.includes(l.email.toLowerCase()) || (l.messageId && low.includes(l.messageId.toLowerCase()));
      if (!mine) continue;
      if (!l.bouncedAt) {
        l.bouncedAt = now();
        counts.bounced++;
      }
      if (!l.bounceKind) {
        l.bounceKind = bounceKind(hay);
        l.bounceReason = bounceReason(hay);
        if (l.bounceKind === 'blocked') counts.blocked++;
      }
    }
    return 'bounce';
  }
  const auto = String(parsed.headers.get('auto-submitted') || '').toLowerCase();
  if ((auto && auto !== 'no') || AUTO_REPLY.test(parsed.subject || '')) return 'auto';
  const lead = matchLead(parsed, idx);
  if (!lead) {
    // Not one of ours? If it answers our email's subject, say so in the log (so nothing is lost).
    if (/ei ehdi vastata/i.test(parsed.subject || '')) {
      counts.unmatched++;
      console.log(`  ? reply from an unknown address: ${from} ("${(parsed.subject || '').slice(0, 60)}"): check it in Gmail`);
    }
    return 'unmatched';
  }
  const text = replyText(parsed).slice(0, 1500);
  if (!lead.repliedAt) {
    lead.repliedAt = now();
    lead.replySnippet = text.replace(/\s+/g, ' ').slice(0, 200); // so you see on the board what they wrote
    counts.replies++;
  }
  if (!lead.optOut && (NO_THANKS.test(text) || COMPLAINT.test(text))) {
    lead.optOut = true; // never emailed again, not even the reminder
    lead.optOutAt = now();
    lead.optOutText = text.replace(/\s+/g, ' ').slice(0, 200);
    if (COMPLAINT.test(text)) {
      lead.complaint = true;
      counts.complaints++;
    }
    counts.noThanks++;
  }
  return 'reply';
}

async function tidy(client, uids, label) {
  if (!uids.length) return;
  try {
    await client.mailboxCreate(label).catch(() => {}); // already exists: fine
    await client.messageFlagsAdd(uids, ['\\Seen'], { uid: true });
    await client.messageMove(uids, label, { uid: true });
    console.log(`  tidied ${uids.length} mail(s) from the inbox into the label "${label}"`);
  } catch (err) {
    console.log(`  (could not tidy the inbox: ${err.message})`);
  }
}

async function checkInbox(db) {
  const idx = buildIndex(db);
  const counts = { replies: 0, noThanks: 0, bounced: 0, blocked: 0, complaints: 0, unmatched: 0 };
  if (!idx.all.length) return counts;
  const client = new ImapFlow({ host: 'imap.gmail.com', port: 993, secure: true, auth: { user: USER, pass: PASS }, logger: false });
  await client.connect();
  try {
    // Replies sometimes end up in Spam: read both folders.
    // QuoteBot/Bounces holds the failure notices we already tidied away: read again only to complete their details.
    for (const box of ['INBOX', '[Gmail]/Spam', 'QuoteBot/Bounces']) {
      let lock;
      try {
        lock = await client.getMailboxLock(box);
      } catch {
        continue; // folder doesn't exist
      }
      try {
        const since = new Date(Date.now() - 30 * 864e5);
        const noise = { bounces: [], auto: [] }; // handled by the robot: tidied out of the inbox afterwards
        for await (const msg of client.fetch({ since }, { uid: true, source: true })) {
          const parsed = await simpleParser(msg.source);
          const kind = processMessage(parsed, msg.source.toString('utf8').slice(0, 200000), idx, USER.toLowerCase(), counts);
          if (box === 'INBOX' && (kind === 'bounce' || kind === 'delay')) noise.bounces.push(msg.uid);
          if (box === 'INBOX' && kind === 'auto') noise.auto.push(msg.uid);
        }
        // The inbox is for people's answers. Failure notices and out-of-office mails are read by the
        // robot, then moved to their own Gmail labels. (A tidy-up problem must never stop the robot.)
        await tidy(client, noise.bounces, 'QuoteBot/Bounces');
        await tidy(client, noise.auto, 'QuoteBot/Auto-replies');
      } finally {
        lock.release();
      }
    }
  } finally {
    await client.logout();
  }
  return counts;
}

// Generic company addresses first (info@, toimisto@): best for a first business email.
function generic(email) {
  return /^(info|toimisto|myynti|asiakaspalvelu|tilaukset|posti|office|sales|yhteys)@/.test(email) ? 0 : 1;
}

// Reads the inbox and saves what it learned. Returns false if the inbox couldn't be read.
async function readInbox(db, label = 'Inbox') {
  const before = JSON.stringify(db);
  try {
    const c = await checkInbox(db);
    if (JSON.stringify(db) !== before) save(db); // only when something changed
    console.log(
      `${label}: ${c.replies} new replies, ${c.noThanks} asked not to be contacted${c.complaints ? ` (${c.complaints} of them a complaint)` : ''}, ${c.bounced} emails failed${c.blocked ? ` (${c.blocked} blocked by the receiver)` : ''}${c.unmatched ? `, ${c.unmatched} from unknown addresses (see ? lines)` : ''}.`
    );
    return true;
  } catch (err) {
    console.log(`⚠️ Could not read the inbox: ${err.message}`);
    return false;
  }
}

async function main() {
  if (!USER || !PASS) throw new Error('GMAIL_USER or GMAIL_APP_PASSWORD is missing (GitHub → Settings → Secrets → Actions).');
  if (!NAME || !PHONE) throw new Error('SENDER_NAME or SENDER_PHONE is missing (GitHub → Settings → Secrets → Actions).');
  // Plain-words check of the secrets (never prints the secret values themselves).
  const userOk = /^[a-z0-9.+_-]+@gmail\.com$/i.test(USER);
  const passOk = /^[a-z]{16}$/i.test(PASS);
  console.log(`Check: GMAIL_USER looks like a Gmail address: ${userOk ? 'YES' : 'NO (must be the full address, e.g. name@gmail.com)'}`);
  console.log(`Check: GMAIL_APP_PASSWORD is 16 letters: ${passOk ? 'YES' : `NO (it has ${PASS.length} characters; an app password is exactly 16 letters)`}`);
  const db = load();
  // OUTREACH_DRY=1 (automatic tests): build the emails but send nothing, and don't read the inbox.
  const dry = process.env.OUTREACH_DRY === '1';

  // Inbox check only (started every evening by the server): reads answers and failure notices, sends nothing.
  if (process.env.OUTREACH_INBOX_ONLY === '1') {
    if (!dry && !(await readInbox(db, 'Inbox check'))) process.exitCode = 1;
    return;
  }

  let inboxOk = true;
  if (MODE === 'live') {
    if (!dry) inboxOk = await readInbox(db);
    // Project paused: the inbox is still read (answers and "no thanks" are recorded), nothing is sent.
    if (process.env.OUTREACH_PAUSED === '1') return console.log('Paused: no emails are sent (OUTREACH_PAUSED in outreach.yml).');
    const day = new Date().toLocaleDateString('en-GB', { timeZone: 'Europe/Helsinki', weekday: 'short' });
    if ((day === 'Sat' || day === 'Sun') && process.env.OUTREACH_IGNORE_WEEKEND !== '1') return console.log('Weekend: no emails today.');
    // Christmas break: owners don't read sales emails then (22 Dec – 6 Jan, Finnish time).
    const md = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Helsinki' }).slice(5);
    if ((md >= '12-22' || md <= '01-06') && process.env.OUTREACH_IGNORE_WEEKEND !== '1') return console.log('Christmas break: no emails until 7 January.');
    // Only in the morning (07:00-10:00 Finnish time). GitHub sometimes starts a run hours late: an email
    // at 02:00 at night looks like spam. (Happened once, 2026-11.) Late runs only read the inbox.
    const hour = Number(new Date().toLocaleTimeString('en-GB', { timeZone: 'Europe/Helsinki', hour: '2-digit', hour12: false }));
    if ((hour < 7 || hour >= 10) && process.env.OUTREACH_IGNORE_WEEKEND !== '1') return console.log(`Outside 07:00-10:00 (now ${hour}:xx): no emails, only the inbox was read.`);
  }

  // Companies a person is already handling (salesperson name or any status on the lead board) are skipped.
  let human = {};
  try {
    human = JSON.parse(fs.readFileSync(STATUS_FILE, 'utf8'));
  } catch {}
  const handled = (l) => {
    const h = human[l.businessId];
    return !!(h && ((h.status && h.status !== 'new') || h.seller));
  };
  const quiet = (l) => !l.optOut && !l.repliedAt && !l.bouncedAt && !handled(l);

  const today = now().slice(0, 10);
  const sentToday = Object.values(db.companies).filter((l) => (l.emailedAt || '').slice(0, 10) === today).length;
  const due = Object.values(db.companies)
    .filter((l) => l.ready && usableEmail(l.email) && !l.emailedAt && quiet(l))
    .sort((a, b) => generic(a.email) - generic(b.email) || (a.listedAt || '').localeCompare(b.listedAt || ''))
    .slice(0, Math.max(0, PER_DAY - (MODE === 'live' ? sentToday : 0)));
  // The reminder: first email at least 7 days ago, no answer, no reminder yet.
  const followUps =
    MODE === 'live'
      ? inboxOk // without a readable inbox we can't know who said no: no reminders today
        ? Object.values(db.companies)
            .filter((l) => l.emailedAt && !l.followUpAt && quiet(l) && Date.now() - new Date(l.emailedAt) >= FOLLOW_UP_DAYS * 864e5)
            .sort((a, b) => a.emailedAt.localeCompare(b.emailedAt))
            .slice(0, PER_DAY)
        : []
      : due.slice(0, 1); // test mode: show you one example reminder

  const transport = dry ? nodemailer.createTransport({ jsonTransport: true }) : nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user: USER, pass: PASS } });
  if (!dry) await transport.verify();
  console.log(`Mode: ${MODE}. Sending ${followUps.length} reminder(s) and ${due.length} new email(s).`);
  const sign = (t) => t.replace('«NIMESI»', NAME).replace('«PUHELIN»', PHONE);
  const pause = () => (dry ? null : sleep(45000 + Math.random() * 60000)); // a natural pace, not a burst

  let n = 0;
  // 1) Reminders (as a reply in the same email thread).
  for (const lead of followUps) {
    const to = MODE === 'live' ? lead.email : USER;
    const subject = MODE === 'live' ? `Re: ${SUBJECT}` : `[TESTI muistutus → ${lead.email}] Re: ${SUBJECT}`;
    const info = await transport.sendMail({
      from: { name: NAME, address: USER },
      to,
      subject,
      text: sign(followUpBody(lead)),
      ...(MODE === 'live' && lead.messageId ? { inReplyTo: lead.messageId, references: lead.messageId } : {}),
      headers: { 'List-Unsubscribe': `<mailto:${USER}?subject=ei%20kiitos>` },
    });
    if (dry) console.log('REMINDER: ' + JSON.parse(info.message).text.split('\n').slice(0, 3).join(' | '));
    n++;
    console.log(`  ${n}. reminder: ${lead.name} (${lead.email})${MODE === 'test' ? ' → sent to you as a test' : ''}`);
    if (MODE === 'live') {
      lead.followUpAt = now();
      save(db);
      await pause();
    }
  }
  // 2) First emails to new companies.
  for (const lead of due) {
    const to = MODE === 'live' ? lead.email : USER;
    const subject = MODE === 'live' ? SUBJECT : `[TESTI → ${lead.email}] ${SUBJECT}`;
    const info = await transport.sendMail({
      from: { name: NAME, address: USER },
      to,
      subject,
      text: sign(emailBody(lead)),
      headers: { 'List-Unsubscribe': `<mailto:${USER}?subject=ei%20kiitos>` },
    });
    if (dry) console.log(JSON.parse(info.message).text.split('\n').slice(0, 3).join(' | '));
    n++;
    console.log(`  ${n}. ${lead.name} (${lead.email})${MODE === 'test' ? ' → sent to you as a test' : ''}`);
    if (MODE === 'live') {
      lead.emailedAt = now();
      lead.messageId = info.messageId; // so the reminder can be a reply in the same thread
      save(db); // saved after every email, so nothing is sent twice even if the run stops
      await pause();
    }
  }
  // Failure notices ("address doesn't exist", "blocked as spam") arrive within minutes: read the inbox again
  // so they show up on the lead board the same morning.
  if (MODE === 'live' && !dry && n > 0) {
    console.log('Waiting 6 minutes, then reading the inbox again...');
    await sleep(6 * 60 * 1000);
    await readInbox(db, 'Inbox after sending');
  }
  console.log(`Done: ${n} sent (${MODE}).`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error('Outreach failed:', err.message);
    process.exit(1);
  });
}

module.exports = { buildIndex, matchLead, replyText, processMessage, bounceKind, bounceReason, usableEmail, NO_THANKS, COMPLAINT };
