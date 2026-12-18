// Lead statuses saved to GitHub (leads/status.json), tested against a pretend GitHub.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

let server;
let file = { content: { '1111111-1': { status: 'emailed', seller: 'Someone' } }, sha: 'v1' };
let puts = 0;
let conflictOnce = true;

before(async () => {
  server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.headers.authorization !== 'Bearer test-token') return res.writeHead(401).end('{"message":"Bad credentials"}');
      if (req.method === 'GET') return res.end(JSON.stringify({ sha: file.sha, content: Buffer.from(JSON.stringify(file.content)).toString('base64') }));
      const b = JSON.parse(body);
      puts++;
      assert.match(b.message, /\[skip ci\] \[skip render\]/);
      if (conflictOnce) {
        // Someone else saved in between: GitHub refuses the old version id.
        conflictOnce = false;
        file = { content: { ...file.content, '2222222-2': { status: 'client', seller: 'Other' } }, sha: 'v2' };
        return res.writeHead(409).end('{"message":"conflict"}');
      }
      if (b.sha !== file.sha) return res.writeHead(409).end('{"message":"conflict"}');
      file = { content: JSON.parse(Buffer.from(b.content, 'base64').toString()), sha: `v${Number(file.sha.slice(1)) + 1}` };
      res.writeHead(200).end(JSON.stringify({ content: { sha: file.sha } }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.GITHUB_TOKEN = 'test-token';
  process.env.GITHUB_API_URL = `http://127.0.0.1:${server.address().port}`;
});
after(() => new Promise((r) => server.close(r)));

test('statuses load from GitHub and save back, keeping other people\'s changes', async () => {
  const ls = require('../server/leadstatus');
  const loaded = await ls.load();
  assert.equal(loaded['1111111-1'].status, 'emailed');
  const r = await ls.setStatus('3333333-3', { status: 'call', seller: 'Me', note: 'Tue 10:00' });
  assert.equal(r.ok, true, r.error);
  assert.equal(puts, 2, 'retried once after the conflict');
  assert.equal(file.content['3333333-3'].status, 'call', 'my change saved');
  assert.equal(file.content['2222222-2'].status, 'client', 'the other person\'s change kept');
  assert.equal(file.content['1111111-1'].seller, 'Someone');
  assert.equal((await ls.setStatus('3333333-3', { status: 'nonsense' })).ok, false);
  assert.equal(ls.info().usingGitHub, true);
});
