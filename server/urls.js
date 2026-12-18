// The public address of this server, used in links inside emails.
// Render sets RENDER_EXTERNAL_URL automatically; PUBLIC_URL in .env overrides it.
function publicBaseUrl() {
  const url = process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${process.env.PORT || 3000}`;
  return url.replace(/\/+$/, '');
}

module.exports = { publicBaseUrl };
