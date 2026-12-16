'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { startServer, ack, waitFor, collect, sleep, connected } = require('./helpers');

// Alle Ereignisse, die ausschließlich Moderatoren auslösen dürfen.
const MODERATOR_EVENTS = [
  ['buzzer:correct', 5], ['buzzer:wrong'], ['buzzer:release'], ['scores:reset'], ['answers:clear'],
  ['question:set', 'Hack'], ['player:remove', 'abcdefgh'], ['player:adjust', { playerId: 'abcdefgh', field: 'score', delta: 1 }],
  ['image:set', Buffer.from('89504e470d0a1a0a00', 'hex')], ['image:clear'],
  ['tipit:assign', { playerId: 'abcdefgh', hintUid: 'abcdefgh' }], ['tipit:unassign', 'abcdefgh'], ['tipit:correct', 'abcdefgh'],
  ['tipit:bonus', true], ['tipit:answers', true], ['tipit:reset-round', { refund: true }], ['tipit:reset-coins'],
  ['tipit:round-create'], ['tipit:round-save', { roundId: 'abcdefgh', revision: 1, data: {} }],
  ['tipit:round-delete', 'abcdefgh'], ['tipit:round-activate', 'abcdefgh'],
  ['audio:start'], ['audio:chunk', { streamId: 'x', data: Buffer.alloc(4) }], ['audio:stop']
];

test('Moderator-Autorisierung', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());

  await t.test('Ohne Anmeldung werden alle Moderator-Ereignisse abgelehnt', async () => {
    const intruder = await env.player('Mallory');
    const fakeCookie = env.client({ cookie: 'bzzr_mod=gefälschtes-token-1234567890' });
    await connected(fakeCookie);
    for (const socket of [intruder, fakeCookie]) {
      for (const [event, payload] of MODERATOR_EVENTS) {
        const result = await ack(socket, event, payload);
        assert.equal(result.ok, false, `${event} darf ohne Anmeldung nicht funktionieren`);
        assert.equal(result.code, 'unauthorized', event);
      }
    }
    assert.equal(env.bzzr.game.question, '');
    assert.equal(env.bzzr.game.tipit.rounds.length, 1);
  });

  await t.test('Moderatorseite nur mit gültiger Anmeldung', async () => {
    for (const path of ['/moderator.html', '/moderator', '/MODERATOR.HTML']) {
      const response = await fetch(`${env.url}${path}`, { redirect: 'manual' });
      assert.equal(response.status, 302, path);
      assert.match(response.headers.get('location'), /^\/login\.html\?next=/);
    }
    for (const path of ['/%6Doderator.html', '/views/moderator.html', '/../views/moderator.html']) {
      const response = await fetch(`${env.url}${path}`, { redirect: 'manual' });
      assert.notEqual(response.status, 200, `${path} darf die Seite nicht ausliefern`);
    }
    const { cookie } = await env.login();
    const response = await fetch(`${env.url}/moderator.html`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Mod Office/);
  });

  await t.test('Login-Cookie ist HttpOnly und SameSite=Strict, Passwort steht nirgends im Frontend', async () => {
    const { response, body } = await env.login();
    assert.equal(body.ok, true);
    const cookie = response.headers.get('set-cookie');
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Strict/);
    for (const path of ['/', '/tipit.html', '/login.html', '/js/common.js', '/js/tipit.js', '/js/login.js']) {
      const text = await (await fetch(`${env.url}${path}`)).text();
      assert.doesNotMatch(text, /test-passwort-123/, path);
    }
  });

  await t.test('Abmelden macht die Sitzung ungültig und trennt offene Moderator-Verbindungen', async () => {
    const { cookie } = await env.login();
    const socket = env.client({ cookie });
    await connected(socket);
    assert.equal((await ack(socket, 'buzzer:release')).ok, true);
    const disconnected = new Promise((resolve) => socket.once('disconnect', resolve));
    await fetch(`${env.url}/api/mod/logout`, { method: 'POST', headers: { cookie } });
    await disconnected;
    const session = await (await fetch(`${env.url}/api/mod/session`, { headers: { cookie } })).json();
    assert.equal(session.authenticated, false);
  });

  await t.test('Brute-Force-Schutz sperrt nach 5 Fehlversuchen', async () => {
    const results = [];
    for (let i = 0; i < 6; i += 1) results.push(await env.login('falsch'));
    assert.deepEqual(results.slice(0, 5).map((r) => r.response.status), [401, 401, 401, 401, 401]);
    assert.equal(results[5].response.status, 429);
    assert.ok(results[5].response.headers.get('retry-after'));
    // Auch das richtige Passwort ist während der Sperre wirkungslos.
    const locked = await env.login();
    assert.equal(locked.response.status, 429);
    assert.equal(locked.cookie, null);
  });
});

test('Fremde Origins und Sicherheits-Header', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());

  await t.test('WebSocket-Verbindungen von fremden Seiten werden abgewiesen', async () => {
    const socket = ioClient(env.url, { transports: ['websocket'], forceNew: true, reconnection: false, extraHeaders: { origin: 'https://evil.example' } });
    const error = await new Promise((resolve) => {
      socket.once('connect', () => resolve(null));
      socket.once('connect_error', resolve);
    });
    socket.disconnect();
    assert.ok(error, 'Verbindung hätte abgelehnt werden müssen');
  });

  await t.test('Content-Security-Policy und weitere Header sind gesetzt', async () => {
    const response = await fetch(`${env.url}/`);
    assert.match(response.headers.get('content-security-policy'), /script-src 'self'/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.equal(response.headers.get('x-powered-by'), null);
  });
});

test('Vertrauliche Spieldaten erreichen nur Berechtigte', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());
  const mod = await env.moderator();
  const round = env.bzzr.game.activeRound();
  const data = {
    name: 'Tiere',
    targetTerm: 'GEHEIMBEGRIFF',
    bonusHintText: 'GEHEIMER-BONUS',
    hints: round.hints.map((hint, index) => ({ ...hint, text: `GEHEIMTEXT-${index + 1}` }))
  };
  assert.equal((await ack(mod, 'tipit:round-save', { roundId: round.id, revision: round.revision, data })).ok, true);

  const anna = await env.player('Anna');
  const annaStates = collect(anna, 'state');
  const ben = await env.player('Ben');
  const benRounds = collect(ben, 'tipit:rounds');
  const benAnswers = collect(ben, 'answer');
  const benStates = collect(ben, 'state');

  await t.test('Spieler erhalten weder Begriff noch Hinweistexte, Bonus oder Sets', async () => {
    const assigned = waitFor(ben, 'state', (state) => state.tipit.hints[0].ownerId === anna.playerId);
    assert.equal((await ack(mod, 'tipit:assign', { playerId: anna.playerId, hintUid: round.hints[0].uid })).ok, true);
    await assigned;
    const serialized = JSON.stringify(benStates);
    for (const secret of ['GEHEIMBEGRIFF', 'GEHEIMER-BONUS', 'GEHEIMTEXT-']) {
      assert.ok(!serialized.includes(secret), `"${secret}" wurde an einen Spieler gesendet`);
    }
    assert.equal(benRounds.length, 0, 'Spieler dürfen keine Sets erhalten');
  });

  await t.test('Käufer sehen ihren eigenen Hinweistext – und nur diesen', async () => {
    const hasHint = (entry) => entry && entry.me && entry.me.hints.length === 1;
    const latest = annaStates[annaStates.length - 1];
    const state = hasHint(latest) ? latest : await waitFor(anna, 'state', hasHint);
    assert.equal(state.me.hints.length, 1);
    assert.equal(state.me.hints[0].text, 'GEHEIMTEXT-1');
    assert.ok(!JSON.stringify(state.tipit).includes('GEHEIMTEXT'), 'Fremde Hinweistexte dürfen nicht enthalten sein');
    assert.equal(state.tipit.targetTerm, undefined);
  });

  await t.test('Antworten bleiben bis zur Freigabe geheim', async () => {
    benAnswers.length = 0;
    const modSaw = waitFor(mod, 'answer', (entry) => entry.answer === 'Katze');
    await ack(anna, 'answer:set', 'Katze');
    await modSaw;
    await sleep(50);
    assert.equal(benAnswers.length, 0, 'Ben darf Annas Antwort nicht live erhalten');
    const latest = benStates[benStates.length - 1];
    assert.equal(latest.players.find((player) => player.id === anna.playerId).answer, undefined);

    const revealed = waitFor(ben, 'state', (state) => state.tipit.answersRevealed);
    await ack(mod, 'tipit:answers', true);
    const state = await revealed;
    assert.equal(state.players.find((player) => player.id === anna.playerId).answer, 'Katze');
    const live = waitFor(ben, 'answer', (entry) => entry.answer === 'Katze!');
    await ack(anna, 'answer:set', 'Katze!');
    await live;
  });

  await t.test('Bonushinweis wird erst nach dem Aufdecken übertragen', async () => {
    const revealed = waitFor(ben, 'state', (state) => state.tipit.bonusRevealed);
    await ack(mod, 'tipit:bonus', true);
    assert.equal((await revealed).tipit.bonusText, 'GEHEIMER-BONUS');
  });

  await t.test('Manipulierte Datentypen werden abgefangen', async () => {
    const player = env.bzzr.game.players.get(anna.playerId);
    const before = player.coins;
    for (const delta of ['1; DROP', {}, [], NaN, 1e9, 0]) {
      const result = await ack(mod, 'player:adjust', { playerId: anna.playerId, field: 'coins', delta });
      assert.equal(result.ok, false, `delta ${JSON.stringify(delta)}`);
    }
    assert.equal((await ack(mod, 'player:adjust', { playerId: anna.playerId, field: '__proto__', delta: 1 })).ok, false);
    assert.equal(player.coins, before);
    assert.equal(typeof player.coins, 'number');
  });

  await t.test('XSS-Payloads werden als reiner, begrenzter Text gespeichert', async () => {
    const socket = env.client();
    await connected(socket);
    const result = await ack(socket, 'player:join', { name: '<img src=x onerror=alert(1)>' });
    assert.equal(result.ok, true);
    const stored = env.bzzr.game.players.get(result.playerId).name;
    assert.equal(stored, '<img src=x onerror=a', 'Name wird nicht verändert/interpretiert, nur auf 20 Zeichen gekürzt');
    // Die Darstellung im Browser erfolgt per textContent – geprüft im Browsertest.
  });
});
