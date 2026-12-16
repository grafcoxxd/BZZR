'use strict';

const path = require('path');

// Spielregeln. Diese Werte bilden die bestehende Spielökonomie ab und
// werden von Server und Tests gemeinsam genutzt.
const RULES = Object.freeze({
  MAX_PLAYERS: 6,
  BUZZER_MIN_POINTS: 1,
  BUZZER_MAX_POINTS: 10,
  WRONG_ANSWER_BONUS_FOR_OTHERS: 1,
  // Jedes Set startet für alle mit 15 Münzen. Wer den Begriff errät, bekommt
  // die in diesem Set nicht ausgegebenen Münzen als TipIt-Punkte gutgeschrieben.
  TIPIT_START_COINS: 15,
  TIPIT_MAX_HINTS_PER_PLAYER: 2,
  TIPIT_HINTS_PER_ROUND: 10,
  TIPIT_DEFAULT_COSTS: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  TIPIT_DEFAULT_BONUS_TEXT: 'Das ist ein Bonushinweis für alle!',
  MAX_SCORE: 9999
});

const LIMITS = Object.freeze({
  NAME: 20,
  ANSWER: 200,
  QUESTION: 300,
  ROUND_NAME: 40,
  TARGET_TERM: 120,
  BONUS_TEXT: 300,
  HINT_TITLE: 60,
  HINT_TEXT: 300,
  HINT_COST_MAX: 99,
  MAX_ROUNDS: 200,
  IMPORT_BYTES: 256 * 1024,
  IMAGE_BYTES: 2 * 1024 * 1024,
  AUDIO_CHUNK_BYTES: 512 * 1024,
  // Bild (2 MB) plus etwas Reserve für den Socket.io-Rahmen.
  SOCKET_BUFFER_BYTES: 2.5 * 1024 * 1024,
  EVENTS_PER_SECOND: 60
});

function readConfig(env = process.env) {
  const isProduction = env.NODE_ENV === 'production';
  return {
    port: Number(env.PORT) || 3000,
    isProduction,
    moderatorPassword: env.MODERATOR_PASSWORD || '',
    dataDir: env.DATA_DIR ? path.resolve(env.DATA_DIR) : path.join(__dirname, '..', 'data'),
    // Hinter einem Reverse-Proxy (z. B. Render, Railway, nginx) auf 1 setzen,
    // damit IP-Adressen (Brute-Force-Schutz) und HTTPS korrekt erkannt werden.
    trustProxy: env.TRUST_PROXY ? (Number.isNaN(Number(env.TRUST_PROXY)) ? env.TRUST_PROXY : Number(env.TRUST_PROXY)) : false,
    secureCookies: env.SECURE_COOKIES ? env.SECURE_COOKIES === 'true' : isProduction,
    sessionHours: Number(env.SESSION_HOURS) || 12,
    offlinePlayerMinutes: env.OFFLINE_PLAYER_MINUTES !== undefined ? Number(env.OFFLINE_PLAYER_MINUTES) : 120
  };
}

module.exports = { RULES, LIMITS, readConfig };
