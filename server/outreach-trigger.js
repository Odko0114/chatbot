// The alarm clock for the outreach emails: at 07:30 Finnish time on weekdays, the server asks
// GitHub to run .github/workflows/outreach.yml. (GitHub's own timer is often hours late; this
// server is kept awake by UptimeRobot, so it is on time.)
// Needs GITHUB_TOKEN with "Actions: Read and write" on the repository. Turn off: OUTREACH_TRIGGER=off.

const { alert } = require('./alerts');

const REPO = process.env.GITHUB_REPO || 'Odko0114/quotebot';
const API = process.env.GITHUB_API_URL || 'https://api.github.com';
const SEND_AT = process.env.OUTREACH_TIME || '07:30'; // Finnish time
const WINDOW_END = '09:00'; // after this, a restarted server doesn't start it (the backup timer does)
const INBOX_AT = process.env.INBOX_CHECK_TIME || '17:00'; // evening inbox check, every day incl. weekends
const INBOX_END = '19:00';
const INBOX_TITLE = 'Inbox check'; // the run-name in outreach.yml
let lastDay = null;
let lastInboxDay = null;

function helsinkiNow(date = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(date)
      .map((p) => [p.type, p.value])
  );
  return { day: `${parts.year}-${parts.month}-${parts.day}`, weekday: parts.weekday, time: `${parts.hour === '24' ? '00' : parts.hour}:${parts.minute}` };
}

// True if the emails should be started now (and haven't been today).
function isDue(now = helsinkiNow()) {
  if (now.weekday === 'Sat' || now.weekday === 'Sun') return false;
  if (now.time < SEND_AT || now.time >= WINDOW_END) return false;
  return lastDay !== now.day;
}

// True if the evening inbox check should be started now.
function isInboxDue(now = helsinkiNow()) {
  if (now.time < INBOX_AT || now.time >= INBOX_END) return false;
  return lastInboxDay !== now.day;
}

// Did a run already start today (Finnish date)? Asked from GitHub, so a restarted server
// never starts the robot twice. (Bug on 2026-11-25: every restart started it again.)
// kind: 'send' = the morning emails, 'inbox' = the evening inbox check.
async function alreadyStartedToday(day = helsinkiNow().day, kind = 'send') {
  const res = await fetch(`${API}/repos/${REPO}/actions/workflows/outreach.yml/runs?event=workflow_dispatch&per_page=20`, {
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN.trim()}`, accept: 'application/vnd.github+json', 'user-agent': 'quotebot' },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`GitHub said ${res.status} when checking today's runs`);
  const data = await res.json();
  return (data.workflow_runs || []).some((r) => helsinkiNow(new Date(r.created_at)).day === day && (r.display_title === INBOX_TITLE) === (kind === 'inbox'));
}

async function startOutreach(inboxOnly = false) {
  const res = await fetch(`${API}/repos/${REPO}/actions/workflows/outreach.yml/dispatches`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.GITHUB_TOKEN.trim()}`, accept: 'application/vnd.github+json', 'user-agent': 'quotebot', 'content-type': 'application/json' },
    body: JSON.stringify({ ref: 'main', ...(inboxOnly ? { inputs: { inbox_only: 'true' } } : {}) }),
    signal: AbortSignal.timeout(15000),
  });
  if (res.status !== 204) throw new Error(`GitHub said ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

async function tick() {
  const now = helsinkiNow();
  if (isDue(now)) {
    lastDay = now.day;
    try {
      if (await alreadyStartedToday(now.day, 'send')) console.log('[outreach] already started today: not starting again');
      else {
        await startOutreach();
        console.log(`[outreach] started the email robot (${now.day} ${now.time})`);
      }
    } catch (err) {
      console.error('[outreach] could not start the email robot:', err.message);
      alert('outreach-trigger', null, 'The sales email robot did not start this morning', `${err.message}\nIf it says 403: on GitHub, give the token "quotebot-leads" the permission "Actions: Read and write".\nThe backup timer on GitHub will still try later today.`);
    }
  }
  if (isInboxDue(now)) {
    lastInboxDay = now.day;
    try {
      if (!(await alreadyStartedToday(now.day, 'inbox'))) {
        await startOutreach(true);
        console.log(`[outreach] started the evening inbox check (${now.day} ${now.time})`);
      }
    } catch (err) {
      console.error('[outreach] could not start the inbox check:', err.message);
    }
  }
}

function startOutreachSchedule() {
  if (!(process.env.GITHUB_TOKEN || '').trim() || process.env.OUTREACH_TRIGGER === 'off') return;
  setInterval(() => tick().catch(() => {}), 60 * 1000);
  tick().catch(() => {});
}

module.exports = { startOutreachSchedule, startOutreach, alreadyStartedToday, tick, isDue, isInboxDue, helsinkiNow, SEND_AT, _reset: () => ((lastDay = null), (lastInboxDay = null)) };
