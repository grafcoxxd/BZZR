'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { io: ioClient } = require('socket.io-client');
const { createBzzrServer } = require('../server');

const PASSWORD = 'test-passwort-123';
const silentLogger = { log() {}, warn() {}, error() {} };

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'bzzr-test-'));
}

async function startServer(options = {}) {
  const dataDir = options.dataDir || tempDir();
  const bzzr = createBzzrServer({
    moderatorPassword: PASSWORD,
    dataDir,
    secureCookies: false,
    offlinePlayerMinutes: 0,
    logger: silentLogger,
    ...options
  });
  const port = await bzzr.listen(0);
  const url = `http://127.0.0.1:${port}`;
  const clients = [];

  function client({ cookie, headers = {} } = {}) {
    const socket = ioClient(url, {
      transports: ['websocket'],
      forceNew: true,
      reconnection: false,
      extraHeaders: { ...(cookie ? { cookie } : {}), ...headers }
    });
    clients.push(socket);
    return socket;
  }

  async function login(password = PASSWORD) {
    const response = await fetch(`${url}/api/mod/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password })
    });
    const setCookie = response.headers.get('set-cookie');
    return { response, body: await response.json(), cookie: setCookie ? setCookie.split(';')[0] : null };
  }

  async function moderator() {
    const { cookie } = await login();
    const socket = client({ cookie });
    await connected(socket);
    return socket;
  }

  async function player(name) {
    const socket = client();
    await connected(socket);
    const result = await ack(socket, 'player:join', { name });
    if (!result.ok) throw new Error(`Beitritt fehlgeschlagen: ${result.error}`);
    socket.playerId = result.playerId;
    socket.token = result.token;
    return socket;
  }

  async function stop() {
    for (const socket of clients) socket.disconnect();
    await bzzr.close();
  }

  return { bzzr, url, dataDir, client, login, moderator, player, stop };
}

function connected(socket) {
  if (socket.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
}

function ack(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const args = payload === undefined ? [] : [payload];
    socket.timeout(3000).emit(event, ...args, (error, response) => (error ? reject(error) : resolve(response)));
  });
}

/** Wartet auf ein Ereignis, dessen Daten die Bedingung erfüllen. */
function waitFor(socket, event, predicate = () => true, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Zeitüberschreitung beim Warten auf "${event}"`));
    }, timeoutMs);
    function handler(data) {
      if (!predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    }
    socket.on(event, handler);
  });
}

/** Sammelt alle Ereignisse eines Typs (für Negativtests). */
function collect(socket, event) {
  const items = [];
  socket.on(event, (data) => items.push(data));
  return items;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Wartet, bis der nächste Zustand die Bedingung erfüllt. */
const nextState = (socket, predicate) => waitFor(socket, 'state', predicate);

module.exports = { startServer, ack, waitFor, collect, sleep, nextState, connected, tempDir, PASSWORD, silentLogger };
