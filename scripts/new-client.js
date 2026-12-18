// Creates a new client folder from the template.
// Usage:  npm run new-client <client-id>     example:  npm run new-client maalaus-virtanen
require('dotenv').config({ quiet: true, override: true });
const fs = require('fs');
const path = require('path');
const { isValidClientId, CLIENTS_DIR } = require('../server/clients');

const id = (process.argv[2] || '').trim();
if (!isValidClientId(id)) {
  console.log('\nUsage: npm run new-client <client-id>');
  console.log('The client id may use only lowercase letters, numbers and dashes, e.g. "maalaus-virtanen".\n');
  process.exit(1);
}
const target = path.join(CLIENTS_DIR, id);
if (fs.existsSync(target)) {
  console.log(`\nA client called "${id}" already exists: clients/${id}\n`);
  process.exit(1);
}
fs.cpSync(path.join(CLIENTS_DIR, '_template'), target, { recursive: true });
const server = process.env.PUBLIC_URL || 'http://localhost:3000';

console.log(`
✅ Created clients/${id}

Now fill in two files:

1) clients/${id}/config.json
   - businessName         company name, e.g. "Maalaus Virtanen Oy"
   - ownerName            the owner's name
   - ownerEmail           where quote requests are emailed
   - brandColor           the company colour, like "#c0392b" (search "color picker" in Google)
   - allowedDomains       the company website, with and without www: ["virtanen.fi", "www.virtanen.fi"]
   - greeting             first message of the chat (Finnish "fi" + English "en")
   - bookingLink          online booking page, or leave "" if none
   - privacyPolicyUrl     link to the company's privacy page
   - monthlyMessageLimit  e.g. 2000
   - contact              phone and email shown if something goes wrong
   - demo                 tagline and address for the demo page

2) clients/${id}/info.md
   Everything the bot may say: services, prices, area, hours, how quotes work, FAQs.
   The bot will NOT say anything that is not written here.

Then restart the server (Ctrl + C, then npm start) and check:
   Demo page:   ${server}/demo/${id}
   Test chat:   npm run chat ${id}

The line the business pastes on their website:
   <script src="${server}/widget.js" data-client="${id}" defer></script>
`);
