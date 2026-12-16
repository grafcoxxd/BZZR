'use strict';

const fs = require('fs');
const express = require('express');
const http = require('http');
const path = require('path');

// Optional: .env im Projektordner laden (Node ≥ 20.12). Bereits gesetzte Variablen haben Vorrang.
const ENV_FILE = path.join(__dirname, '.env');
if (require.main === module && typeof process.loadEnvFile === 'function' && fs.existsSync(ENV_FILE)) {
  process.loadEnvFile(ENV_FILE);
}
const { Server } = require('socket.io');
const { readConfig, LIMITS } = require('./lib/config');
const { createAuth } = require('./lib/auth');
const { Game } = require('./lib/game');
const { attachSockets } = require('./lib/sockets');

const PUBLIC_DIR = path.join(__dirname, 'public');
// Seiten, die nicht frei ausgeliefert werden (nur nach Anmeldung).
const PRIVATE_DIR = path.join(__dirname, 'views');

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'"
  ].join('; ')
};

function createBzzrServer(overrides = {}) {
  const config = { ...readConfig(), ...overrides };
  const logger = overrides.logger || console;

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', config.trustProxy);

  const auth = createAuth({
    password: config.moderatorPassword,
    sessionHours: config.sessionHours,
    secureCookies: config.secureCookies,
    logger
  });
  const game = new Game({ dataDir: config.dataDir, offlinePlayerMinutes: config.offlinePlayerMinutes, logger, persist: config.persist !== false });

  app.use((req, res, next) => {
    res.set(SECURITY_HEADERS);
    if (config.secureCookies) res.set('Strict-Transport-Security', 'max-age=15552000');
    next();
  });

  // --- Moderator-Anmeldung ---
  app.post('/api/mod/login', express.json({ limit: '2kb' }), auth.loginHandler);
  app.post('/api/mod/logout', auth.logoutHandler);
  app.get('/api/mod/session', auth.sessionHandler);

  // Die Moderatorseite wird nur angemeldeten Moderatoren ausgeliefert.
  app.get(['/moderator', '/moderator.html'], auth.requireModeratorPage, (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.sendFile(path.join(PRIVATE_DIR, 'moderator.html'));
  });

  // --- Aktuelles Fragebild (öffentlich, da es ohnehin allen angezeigt wird) ---
  app.get('/question-image/:id', (req, res) => {
    if (!game.image || game.image.id !== req.params.id) return res.status(404).end();
    res.set('Content-Type', game.image.mime);
    res.set('Cache-Control', 'public, max-age=86400, immutable');
    return res.send(game.image.data);
  });

  app.use(express.static(PUBLIC_DIR, {
    index: 'index.html',
    setHeaders(res, filePath) {
      if (/[\\/](fonts|sounds)[\\/]/.test(filePath) || filePath.endsWith('favicon.png')) {
        res.set('Cache-Control', 'public, max-age=604800');
      } else {
        // HTML, CSS und JS: immer per ETag revalidieren, damit Updates sofort ankommen.
        res.set('Cache-Control', 'no-cache');
      }
    }
  }));

  const server = http.createServer(app);
  const io = new Server(server, {
    maxHttpBufferSize: LIMITS.SOCKET_BUFFER_BYTES,
    // Schutz vor Cross-Site-WebSocket-Hijacking: Browser-Verbindungen nur von der eigenen Origin.
    allowRequest: (req, callback) => {
      const origin = req.headers.origin;
      if (!origin) return callback(null, true);
      try {
        return callback(null, new URL(origin).host === req.headers.host);
      } catch {
        return callback(null, false);
      }
    }
  });
  const sockets = attachSockets(io, { game, auth, logger });

  return {
    app,
    server,
    io,
    game,
    auth,
    config,
    listen(port = config.port) {
      return new Promise((resolve) => server.listen(port, () => resolve(server.address().port)));
    },
    async close() {
      game.flushSave();
      sockets.close();
      auth.close();
      await new Promise((resolve) => io.close(() => resolve()));
    }
  };
}

if (require.main === module) {
  const bzzr = createBzzrServer();
  bzzr.listen().then((port) => {
    console.log(`BZZR läuft auf http://localhost:${port}`);
    console.log(`Daten werden gespeichert in: ${bzzr.config.dataDir}`);
  });
  const shutdown = () => {
    bzzr.game.flushSave();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createBzzrServer };
