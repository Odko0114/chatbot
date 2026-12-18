// The 07:30 alarm must never start the robot twice on the same day, even after a server restart.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

let server;
let runs = [];
let dispatches = 0;
before(async () => {
  server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') return res.end(JSON.stringify({ workflow_runs: runs }));
    dispatches++;
    runs.push({ created_at: new Date().toISOString() });
    res.writeHead(204).end();
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.GITHUB_TOKEN = 'test-token';
  process.env.GITHUB_API_URL = `http://127.0.0.1:${server.address().port}`;
  process.env.OUTREACH_TIME = '00:00';
  process.env.INBOX_CHECK_TIME = '23:59'; // the evening check must never be due during this test
});
after(() => new Promise((r) => server.close(r)));

test('outreach alarm: a restarted server sees today\'s run on GitHub and does not start again', async () => {
  const t = require('../server/outreach-trigger');
  const now = t.helsinkiNow();
  // Only meaningful on weekdays before 09:00 Finnish time; otherwise just check the GitHub question.
  assert.equal(await t.alreadyStartedToday(now.day), false);
  runs = [{ created_at: new Date().toISOString() }];
  assert.equal(await t.alreadyStartedToday(now.day), true);
  // The evening inbox check is counted separately from the morning send (they have different run names).
  runs = [{ created_at: new Date().toISOString(), display_title: 'Send outreach emails' }];
  assert.equal(await t.alreadyStartedToday(now.day, 'inbox'), false);
  assert.equal(await t.alreadyStartedToday(now.day, 'send'), true);
  runs = [{ created_at: new Date().toISOString(), display_title: 'Inbox check' }];
  assert.equal(await t.alreadyStartedToday(now.day, 'inbox'), true);
  assert.equal(await t.alreadyStartedToday(now.day, 'send'), false);
  runs = [{ created_at: new Date().toISOString() }];
  t._reset(); // like a server restart
  await t.tick();
  assert.equal(dispatches, 0, 'never a second start on the same day');
});
