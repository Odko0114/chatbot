// Prints a client's private owner-page link.
// Usage: npm run owner-link <client-id>
// Note: the link only works on a server that has the SAME OWNER_LINK_SECRET.
// The easiest place to find the live links is Render's log (printed at startup).
require('dotenv').config({ quiet: true, override: true });
const { loadClient } = require('../server/clients');
const { ownerLink } = require('../server/owner');
const client = loadClient(process.argv[2] || '');
if (!client) {
  console.log('\nUsage: npm run owner-link <client-id>\n');
  process.exit(1);
}
console.log(`\n${client.config.businessName}: ${ownerLink(client)}\n`);
