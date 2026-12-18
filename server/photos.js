// Photos customers attach in the chat.
// Stored as data/<client-id>/photos/<conversation-id>/<photo-id>.jpg
// Photos that become part of a quote request are kept with it; others are
// deleted after 30 days by cleanup.js.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DATA_DIR } = require('./storage');

const MAX_PHOTOS_PER_CONVERSATION = 10;
const MAX_BYTES = 4 * 1024 * 1024;
const PHOTO_ID = /^[0-9a-f]{32}$/;
const CONV_ID = /^[A-Za-z0-9-]{8,64}$/;

function photoDir(clientId, conversationId) {
  return path.join(DATA_DIR, clientId, 'photos', conversationId);
}

function listPhotos(clientId, conversationId) {
  if (!CONV_ID.test(conversationId || '')) return [];
  const dir = photoDir(clientId, conversationId);
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => /^[0-9a-f]{32}\.jpg$/.test(f))
    .map((f) => ({ id: f.slice(0, 32), at: fs.statSync(path.join(dir, f)).mtimeMs }))
    .sort((a, b) => a.at - b.at)
    .map((p) => p.id);
}

// Returns { ok: true, id } or { ok: false, error }.
function savePhoto(clientId, conversationId, buffer) {
  if (!CONV_ID.test(conversationId || '')) return { ok: false, error: 'bad conversation' };
  if (!Buffer.isBuffer(buffer) || buffer.length < 100 || buffer.length > MAX_BYTES) return { ok: false, error: 'bad size' };
  // A real JPEG file starts with the bytes FF D8 FF.
  if (buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) return { ok: false, error: 'not a jpeg' };
  if (listPhotos(clientId, conversationId).length >= MAX_PHOTOS_PER_CONVERSATION) return { ok: false, error: 'too many photos' };
  const id = crypto.randomBytes(16).toString('hex');
  const dir = photoDir(clientId, conversationId);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${id}.jpg`), buffer);
  return { ok: true, id };
}

// Full path of a photo, or null. Only accepts ids that belong to the given quote record.
function photoFile(clientId, record, photoId) {
  if (!record || !PHOTO_ID.test(photoId || '') || !(record.photos || []).includes(photoId)) return null;
  const file = path.join(photoDir(clientId, record.conversationId), `${photoId}.jpg`);
  return fs.existsSync(file) ? file : null;
}

module.exports = { savePhoto, listPhotos, photoFile, photoDir, MAX_PHOTOS_PER_CONVERSATION };
