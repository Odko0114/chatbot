// Helpers for the automatic tests (npm test).
// They start a pretend AI (so tests are free and need no key) and a real QuoteBot
// server that saves everything in a temporary folder (never the real data/ folder).

const http = require('http');
const net = require('net');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

function freePort() {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

// A pretend Anthropic API. What it answers depends on the customer's last message:
//   contains "TARJOUS" -> uses the quote tool;  contains "EMPTY" -> empty answer;
//   otherwise -> a short Finnish price answer. Info-sheet requests get a small sheet.
async function startFakeAI() {
  const requests = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      let b = {};
      try {
        b = JSON.parse(body || '{}');
      } catch {}
      requests.push({ url: req.url, headers: req.headers, body: b });
      const msgs = b.messages || [];
      const last = msgs[msgs.length - 1] || {};
      const text = typeof last.content === 'string' ? last.content : '';
      const answer = (content, stop = 'end_turn') => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ id: 'msg_test', type: 'message', role: 'assistant', model: b.model, content, stop_reason: stop, usage: { input_tokens: 10, output_tokens: 5 } }));
      };
      if (typeof b.system === 'string' && b.system.includes('information sheet')) {
        return answer([{ type: 'text', text: '# Testimaalaus Oy\nMaalaustöitä Seinäjoella.\n## Palvelut ja hinnat\n### Sisämaalaus\n- 40 €/h' }]);
      }
      if (Array.isArray(last.content) && last.content.some((c) => c.type === 'tool_result')) {
        return answer([{ type: 'text', text: 'Kiitos! Välitin tarjouspyyntösi omistajalle.' }]);
      }
      if (text.includes('TARJOUS')) {
        return answer(
          [
            {
              type: 'tool_use',
              id: 'toolu_test1',
              name: 'submit_quote_request',
              input: { name: 'Testi Asiakas', phone: '040 111 2222', area: 'Seinäjoki', job_type: 'Muuttosiivous', job_details: 'Kaksio 50 m²', preferred_timing: 'Ensi viikolla', customer_language: 'fi' },
            },
          ],
          'tool_use'
        );
      }
      if (text.includes('EMPTY')) return answer([{ type: 'text', text: '' }]);
      answer([{ type: 'text', text: 'Kotisiivous maksaa 45 €/h.' }]);
    });
  });
  const port = await freePort();
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${port}`, requests, stop: () => new Promise((r) => server.close(r)) };
}

async function startServer(aiUrl) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'quotebot-test-'));
  const port = await freePort();
  const env = {
    ...(process.env.LEADS_FILE ? { LEADS_FILE: process.env.LEADS_FILE } : {}),
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    QUOTEBOT_TEST: '1',
    PORT: String(port),
    DATA_DIR: dataDir,
    ANTHROPIC_API_KEY: 'sk-ant-test-key',
    ANTHROPIC_BASE_URL: aiUrl,
    OWNER_LINK_SECRET: 'test-secret',
  };
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server', 'index.js')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => (output += d));
  child.stderr.on('data', (d) => (output += d));
  const url = `http://localhost:${port}`;
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(`${url}/health`)).ok) break;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  // The test process uses the same settings, so it can work out secret links itself.
  Object.assign(process.env, env);
  return {
    url,
    dataDir,
    output: () => output,
    stop: async () => {
      child.kill();
      await new Promise((r) => child.once('exit', r));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

// Waits until check() returns something truthy (max ~5 s).
async function waitFor(check) {
  for (let i = 0; i < 50; i++) {
    const v = await check();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
  return null;
}

module.exports = { startFakeAI, startServer, waitFor };
