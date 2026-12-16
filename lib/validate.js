'use strict';

// Zentrale Eingabeprüfung für alle Daten, die von Clients kommen.
// Alles, was hier nicht durchkommt, wird verworfen statt "repariert".

// Steuerzeichen und unsichtbare Richtungs-/Trennzeichen (u. a. gegen optische Täuschung in Namen).
const CONTROL_CHARS = new RegExp('[\\u0000-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u2028-\\u202E\\u2066-\\u2069]', 'g');

function cleanText(value, maxLength, { allowEmpty = true } = {}) {
  if (typeof value !== 'string') return null;
  const cleaned = value.replace(CONTROL_CHARS, '').trim().slice(0, maxLength);
  if (!allowEmpty && cleaned.length === 0) return null;
  return cleaned;
}

// Wie cleanText, aber ohne trim(): für Eingaben, die live mitgetippt werden
// (ein Leerzeichen am Ende ist dort ein gewolltes Zwischenergebnis).
function cleanLiveText(value, maxLength) {
  if (typeof value !== 'string') return null;
  return value.replace(CONTROL_CHARS, '').slice(0, maxLength);
}

function toInt(value, min, max) {
  const number = typeof value === 'number' ? value : (typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN);
  if (!Number.isFinite(number) || !Number.isInteger(number)) return null;
  if (number < min || number > max) return null;
  return number;
}

function clampInt(value, min, max, fallback) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{6,64}$/.test(value);
}

// Bildprüfung anhand der echten Dateisignatur ("Magic Bytes") statt nur des MIME-Typs.
const IMAGE_SIGNATURES = {
  'image/png': (b) => b.length > 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  'image/jpeg': (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff,
  'image/gif': (b) => b.length > 6 && b.toString('ascii', 0, 4) === 'GIF8',
  'image/webp': (b) => b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP'
};

function detectImageType(buffer) {
  for (const [mime, matches] of Object.entries(IMAGE_SIGNATURES)) {
    if (matches(buffer)) return mime;
  }
  return null;
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  return null;
}

module.exports = {
  cleanText,
  cleanLiveText,
  toInt,
  clampInt,
  isPlainObject,
  isId,
  detectImageType,
  toBuffer
};
