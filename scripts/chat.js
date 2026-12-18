// Chat with a client's bot from the terminal.
// Usage (with the server running in another Terminal window):
//   npm run chat lakeuden-puhdas
require('dotenv').config({ quiet: true, override: true });
const readline = require('readline');
const crypto = require('crypto');

const clientId = process.argv[2];
const server = process.env.PUBLIC_URL || `http://localhost:${process.env.PORT || 3000}`;
if (!clientId) {
  console.log('Usage: npm run chat <client-id>   (example: npm run chat lakeuden-puhdas)');
  process.exit(1);
}

const conversationId = crypto.randomUUID();
const history = [];
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

async function main() {
  const cfgRes = await fetch(`${server}/api/config/${clientId}`, { headers: { Origin: 'http://localhost' } }).catch(() => null);
  if (!cfgRes) {
    console.log(`Could not reach the server at ${server}. Is "npm start" running in another window?`);
    process.exit(1);
  }
  if (!cfgRes.ok) {
    console.log(`Unknown client "${clientId}".`);
    process.exit(1);
  }
  const cfg = await cfgRes.json();
  console.log(`\nChatting with ${cfg.businessName}'s bot. Type "exit" to quit.\n`);
  console.log(`Bot: ${cfg.greeting[cfg.defaultLanguage] || cfg.greeting.fi}\n`);
  ask();
}

function ask() {
  rl.question('You: ', async (text) => {
    text = text.trim();
    if (!text) return ask();
    if (text.toLowerCase() === 'exit') return rl.close();
    history.push({ role: 'user', content: text });
    const res = await fetch(`${server}/api/chat/${clientId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'http://localhost' },
      body: JSON.stringify({ conversationId, messages: history }),
    });
    const data = await res.json();
    if (!res.ok && !data.reply) {
      console.log(`(error: ${data.error})\n`);
      history.pop();
      return ask();
    }
    history.push({ role: 'assistant', content: data.reply });
    console.log(`\nBot: ${data.reply}${data.quoteSubmitted ? '\n     ✅ [quote request sent to owner]' : ''}\n`);
    ask();
  });
}

main();
