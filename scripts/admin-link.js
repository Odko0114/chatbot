// Prints your private admin page link.  Usage: npm run admin-link
// It only works on a server with the SAME OWNER_LINK_SECRET. The live link is in Render's log.
require('dotenv').config({ quiet: true, override: true });
console.log(`\nAdmin page: ${require('../server/admin').adminLink()}\n`);
