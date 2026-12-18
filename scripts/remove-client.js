// Removes a client and deletes all their data (same as the button on the admin page).
// Usage: npm run remove-client <client-id>
const readline = require('readline');
const { loadClientRaw } = require('../server/clients');
const { removeClient } = require('../server/offboarding');
const id = process.argv[2];
const raw = id && loadClientRaw(id);
if (!raw) {
  console.log('\nUsage: npm run remove-client <client-id>\n');
  process.exit(1);
}
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
rl.question(`\nDelete ${raw.config.businessName} and ALL its data? Type the client ID to confirm: `, (answer) => {
  rl.close();
  if (answer.trim() !== id) return console.log('Not removed.\n');
  const s = removeClient(id);
  console.log(`\n✓ Removed ${s.name}. Deleted ${s.quotes} quote request(s) and all other data.${s.githubFolder ? `\nYou can also delete the folder clients/${id} on GitHub.` : ''}\n`);
});
