// The server fetches the fresh lead list from GitHub and uses the newer copy.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');

let server;
let remote;
before(async () => {
  server = http.createServer((req, res) => {
    if (req.headers.authorization !== 'Bearer t' || !/raw/.test(req.headers.accept || '')) return res.writeHead(401).end('{}');
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(remote));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  process.env.GITHUB_TOKEN = 't';
  process.env.GITHUB_API_URL = `http://127.0.0.1:${server.address().port}`;
  delete process.env.LEADS_FILE;
});
after(() => new Promise((r) => server.close(r)));

test('lead list: a newer copy on GitHub wins, an older one does not', async () => {
  const d = require('../server/leadsdata');
  remote = { updated: '2999-01-01T00:00:00.000Z', companies: { x: { name: 'Uusi Oy' } } };
  await d.refresh();
  assert.equal(d.readLeadsFile().companies.x.name, 'Uusi Oy');
  remote = { updated: '2000-01-01T00:00:00.000Z', companies: { y: { name: 'Vanha Oy' } } };
  await d.refresh();
  assert.ok(!d.readLeadsFile().companies.y, 'older than the deployed copy: ignored');
});
