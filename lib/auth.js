'use strict';

const crypto = require('crypto');

const COOKIE_NAME = 'bzzr_mod';
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 15 * 60 * 1000;
const FAILURE_DELAY_MS = 600;

function sha256(value) {
  return crypto.createHash('sha256').update(String(value), 'utf8').digest();
}

function parseCookies(header) {
  const cookies = {};
  if (typeof header !== 'string') return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    const key = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (!key) continue;
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

/**
 * Moderator-Anmeldung: Passwort aus der Umgebung, Sitzungen als zufällige
 * Tokens im Arbeitsspeicher (HttpOnly-Cookie), Brute-Force-Sperre pro IP.
 */
function createAuth({ password, sessionHours, secureCookies, logger = console }) {
  let effectivePassword = password;
  let generated = false;
  if (!effectivePassword) {
    effectivePassword = crypto.randomBytes(9).toString('base64url');
    generated = true;
  }
  const passwordHash = sha256(effectivePassword);
  const sessionTtlMs = sessionHours * 60 * 60 * 1000;
  const sessions = new Map(); // tokenHash(hex) -> { expiresAt }
  const attempts = new Map(); // ip -> { failures, lockedUntil, firstFailureAt }
  const sessionListeners = new Set();

  if (generated) {
    logger.warn('⚠️  MODERATOR_PASSWORD ist nicht gesetzt. Für diesen Serverlauf wurde ein Passwort erzeugt:');
    logger.warn(`    Moderator-Passwort: ${effectivePassword}`);
  }

  function tokenKey(token) {
    return sha256(token).toString('hex');
  }

  function checkPassword(candidate) {
    if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 200) return false;
    return crypto.timingSafeEqual(sha256(candidate), passwordHash);
  }

  function createSession() {
    const token = crypto.randomBytes(32).toString('base64url');
    sessions.set(tokenKey(token), { expiresAt: Date.now() + sessionTtlMs });
    return token;
  }

  function isValidToken(token) {
    if (typeof token !== 'string' || token.length < 20) return false;
    const key = tokenKey(token);
    const session = sessions.get(key);
    if (!session) return false;
    if (session.expiresAt < Date.now()) {
      sessions.delete(key);
      return false;
    }
    return true;
  }

  function destroySession(token) {
    if (typeof token !== 'string') return;
    const key = tokenKey(token);
    if (sessions.delete(key)) {
      for (const listener of sessionListeners) listener(key);
    }
  }

  function tokenFromCookieHeader(header) {
    return parseCookies(header)[COOKIE_NAME] || null;
  }

  function isAuthenticatedRequest(req) {
    return isValidToken(tokenFromCookieHeader(req.headers.cookie));
  }

  function lockStatus(ip) {
    const entry = attempts.get(ip);
    if (!entry) return { locked: false };
    if (entry.lockedUntil && entry.lockedUntil > Date.now()) {
      return { locked: true, retryAfterSeconds: Math.ceil((entry.lockedUntil - Date.now()) / 1000) };
    }
    if (entry.lockedUntil || Date.now() - entry.firstFailureAt > LOCKOUT_MS) attempts.delete(ip);
    return { locked: false };
  }

  function registerFailure(ip) {
    const now = Date.now();
    const entry = attempts.get(ip) || { failures: 0, firstFailureAt: now, lockedUntil: 0 };
    entry.failures += 1;
    if (entry.failures >= MAX_FAILED_ATTEMPTS) {
      entry.lockedUntil = now + LOCKOUT_MS;
      logger.warn(`Moderator-Login für ${ip} nach ${entry.failures} Fehlversuchen für 15 Minuten gesperrt.`);
    }
    attempts.set(ip, entry);
    return Math.max(0, MAX_FAILED_ATTEMPTS - entry.failures);
  }

  function cookieHeader(token, maxAgeSeconds) {
    const parts = [
      `${COOKIE_NAME}=${token}`,
      'Path=/',
      'HttpOnly',
      'SameSite=Strict',
      `Max-Age=${maxAgeSeconds}`
    ];
    if (secureCookies) parts.push('Secure');
    return parts.join('; ');
  }

  // --- Express-Routen ---
  function loginHandler(req, res) {
    const ip = req.ip || 'unknown';
    const status = lockStatus(ip);
    if (status.locked) {
      res.set('Retry-After', String(status.retryAfterSeconds));
      return res.status(429).json({
        ok: false,
        error: `Zu viele Fehlversuche. Bitte in ${Math.ceil(status.retryAfterSeconds / 60)} Minuten erneut versuchen.`
      });
    }

    const candidate = req.body && req.body.password;
    if (!checkPassword(candidate)) {
      const remaining = registerFailure(ip);
      return setTimeout(() => {
        res.status(401).json({
          ok: false,
          error: remaining > 0
            ? `Falsches Passwort. Noch ${remaining} Versuch${remaining === 1 ? '' : 'e'}.`
            : 'Falsches Passwort. Der Login ist jetzt für 15 Minuten gesperrt.'
        });
      }, FAILURE_DELAY_MS);
    }

    attempts.delete(ip);
    const token = createSession();
    res.set('Set-Cookie', cookieHeader(token, Math.floor(sessionTtlMs / 1000)));
    return res.json({ ok: true });
  }

  function logoutHandler(req, res) {
    destroySession(tokenFromCookieHeader(req.headers.cookie));
    res.set('Set-Cookie', cookieHeader('', 0));
    res.json({ ok: true });
  }

  function sessionHandler(req, res) {
    res.set('Cache-Control', 'no-store');
    res.json({ authenticated: isAuthenticatedRequest(req) });
  }

  function requireModeratorPage(req, res, next) {
    if (isAuthenticatedRequest(req)) return next();
    return res.redirect(302, `/login.html?next=${encodeURIComponent(req.originalUrl)}`);
  }

  // Aufräumen abgelaufener Sitzungen und Sperren.
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, session] of sessions) if (session.expiresAt < now) sessions.delete(key);
    for (const ip of attempts.keys()) lockStatus(ip);
  }, 10 * 60 * 1000);
  cleanupTimer.unref();

  return {
    generatedPassword: generated ? effectivePassword : null,
    tokenKey,
    isValidToken,
    tokenFromCookieHeader,
    isAuthenticatedRequest,
    onSessionDestroyed: (listener) => sessionListeners.add(listener),
    loginHandler,
    logoutHandler,
    sessionHandler,
    requireModeratorPage,
    close: () => clearInterval(cleanupTimer)
  };
}

module.exports = { createAuth, parseCookies, COOKIE_NAME };
