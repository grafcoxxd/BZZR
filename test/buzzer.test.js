'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startServer, ack, waitFor, collect, sleep, nextState, connected } = require('./helpers');

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

test('Buzzer-Modus', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());
  const sockets = {};

  await t.test('Spieler treten bei und erhalten eindeutige IDs und Farben', async () => {
    const anna = sockets.Anna = await env.player('Anna');
    const ben = sockets.Ben = await env.player('Ben');
    assert.notEqual(anna.playerId, ben.playerId);
    const state = env.bzzr.game.snapshotFor({ isMod: true });
    const colors = state.players.map((player) => player.color);
    assert.equal(new Set(colors).size, colors.length);
    assert.deepEqual(state.players.map((player) => player.score), [0, 0]);
  });

  await t.test('Doppelte Namen werden abgelehnt (Groß-/Kleinschreibung egal)', async () => {
    const socket = env.client();
    await connected(socket);
    const result = await ack(socket, 'player:join', { name: '  aNNa ' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'name-taken');
  });

  await t.test('Ungültige Namen werden abgelehnt', async () => {
    const socket = env.client();
    await connected(socket);
    for (const name of ['', '   ', null, 42, { x: 1 }, '​']) {
      const result = await ack(socket, 'player:join', { name });
      assert.equal(result.ok, false, `Name ${JSON.stringify(name)} sollte abgelehnt werden`);
    }
  });

  await t.test('Ein vom Client gesendeter Punktestand wird ignoriert', async () => {
    const socket = env.client();
    await connected(socket);
    const result = await ack(socket, 'player:join', { name: 'Cheater', score: 9999, coins: 9999 });
    assert.ok(result.ok);
    const player = env.bzzr.game.players.get(result.playerId);
    assert.equal(player.score, 0);
    assert.equal(player.coins, 15);
    await ack(socket, 'player:leave');
  });

  await t.test('Maximal 6 Spieler – der 7. erhält eine verständliche Meldung', async () => {
    for (const name of ['C', 'D', 'E', 'F']) await env.player(name);
    const socket = env.client();
    await connected(socket);
    const result = await ack(socket, 'player:join', { name: 'Siebter' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'full');
    assert.match(result.error, /voll/);
    assert.equal(env.bzzr.game.players.size, 6);
  });

  await t.test('Der erste Buzzer gewinnt, weitere werden abgelehnt', async () => {
    const mod = await env.moderator();
    const winnerState = nextState(mod, (state) => state.buzzer.locked);
    const [first, second] = await Promise.all([
      ack(sockets.Anna, 'buzzer:press'),
      sleep(5).then(() => ack(sockets.Ben, 'buzzer:press'))
    ]);
    assert.equal(first.ok, true);
    assert.equal(second.ok, false);
    assert.equal(second.code, 'locked');
    const state = await winnerState;
    assert.equal(state.buzzer.winnerName, 'Anna');
    mod.disconnect();
  });

  await t.test('Richtig vergibt die gewählten Punkte, ungültige Punkte werden abgelehnt', async () => {
    const mod = await env.moderator();
    for (const points of [0, 11, -5, '3x', 2.5, null]) {
      const result = await ack(mod, 'buzzer:correct', points);
      assert.equal(result.ok, false, `Punkte ${JSON.stringify(points)} sollten abgelehnt werden`);
    }
    const unlocked = nextState(mod, (state) => !state.buzzer.locked);
    const result = await ack(mod, 'buzzer:correct', 3);
    assert.equal(result.ok, true);
    const state = await unlocked;
    assert.equal(state.players.find((player) => player.name === 'Anna').score, 3);
    mod.disconnect();
  });

  await t.test('Falsch gibt allen anderen verbundenen Spielern +1', async () => {
    const mod = await env.moderator();
    await ack(sockets.Ben, 'buzzer:press');
    const before = Object.fromEntries([...env.bzzr.game.players.values()].map((player) => [player.name, player.score]));
    const fx = waitFor(mod, 'fx', (event) => event.type === 'wrong');
    assert.equal((await ack(mod, 'buzzer:wrong')).ok, true);
    await fx;
    for (const player of env.bzzr.game.players.values()) {
      const expected = player.name === 'Ben' ? before[player.name] : before[player.name] + 1;
      assert.equal(player.score, expected, player.name);
    }
    assert.equal(env.bzzr.game.buzzer.locked, false);
    mod.disconnect();
  });
});

test('Wiederverbindung, Moderator-Reload und Späteinsteiger', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());

  await t.test('Nach einem Reconnect ist der Buzzer wieder benutzbar und der Punktestand bleibt', async () => {
    const mod = await env.moderator();
    const anna = await env.player('Anna');
    await ack(anna, 'buzzer:press');
    await ack(mod, 'buzzer:correct', 5);
    anna.disconnect();
    await sleep(50);
    assert.equal(env.bzzr.game.snapshotFor({ isMod: true }).players[0].online, false);

    const again = env.client();
    const firstState = waitFor(again, 'state');
    await connected(again);
    const state = await firstState;
    assert.equal(state.buzzer.locked, false, 'Buzzer muss nach Reconnect frei sein');
    const resumed = await ack(again, 'player:resume', { token: anna.token });
    assert.equal(resumed.ok, true);
    assert.equal(resumed.playerId, anna.playerId);
    assert.equal(env.bzzr.game.players.get(anna.playerId).score, 5);
    assert.equal((await ack(again, 'buzzer:press')).ok, true);
    await ack(mod, 'buzzer:release');
  });

  await t.test('Reconnect während gesperrtem Buzzer zeigt den richtigen Gewinner', async () => {
    const ben = await env.player('Ben');
    await ack(ben, 'buzzer:press');
    const late = env.client();
    const state = await waitFor(late, 'state');
    assert.equal(state.buzzer.locked, true);
    assert.equal(state.buzzer.winnerName, 'Ben');
  });

  await t.test('Moderator-Reload stellt Gewinner wieder her, Bewertung funktioniert weiter', async () => {
    const mod = await env.moderator();
    const state = await waitFor(mod, 'state');
    assert.equal(state.buzzer.locked, true);
    assert.equal(state.buzzer.winnerName, 'Ben');
    assert.equal((await ack(mod, 'buzzer:correct', 2)).ok, true);
  });

  await t.test('Unbekannte Sitzungstokens werden abgelehnt', async () => {
    const socket = env.client();
    await connected(socket);
    const result = await ack(socket, 'player:resume', { token: 'x'.repeat(30) });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'unknown');
  });

  await t.test('Späteinsteiger erhalten Frage und Fragebild', async () => {
    const mod = await env.moderator();
    assert.equal((await ack(mod, 'question:set', 'Wie heißt die Hauptstadt?')).ok, true);
    const result = await ack(mod, 'image:set', PNG);
    assert.equal(result.ok, true);

    const late = env.client();
    const state = await waitFor(late, 'state');
    assert.equal(state.question, 'Wie heißt die Hauptstadt?');
    assert.equal(state.imageId, result.imageId);

    const response = await fetch(`${env.url}/question-image/${state.imageId}`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
    assert.equal((await fetch(`${env.url}/question-image/falsche-id`)).status, 404);
  });

  await t.test('Bilder: falscher Typ und Übergröße werden serverseitig abgelehnt', async () => {
    const mod = await env.moderator();
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');
    assert.match((await ack(mod, 'image:set', svg)).error, /Nicht unterstütztes Bildformat/);
    assert.match((await ack(mod, 'image:set', 'data:image/png;base64,AAAA')).error, /Keine Bilddaten/);
    const big = Buffer.concat([PNG, Buffer.alloc(2 * 1024 * 1024)]);
    const result = await ack(mod, 'image:set', big);
    assert.equal(result.ok, false);
    assert.match(result.error, /zu groß/);
    assert.equal((await ack(mod, 'image:clear')).ok, true);
    assert.equal(env.bzzr.game.image, null);
  });

  await t.test('Antworten können vom Moderator geleert werden', async () => {
    const mod = await env.moderator();
    const carla = await env.player('Carla');
    const answerSeen = waitFor(mod, 'answer', (data) => data.answer === 'Berlin');
    await ack(carla, 'answer:set', 'Berlin');
    await answerSeen;
    const cleared = waitFor(carla, 'answers:cleared');
    const clearedState = nextState(mod, (state) => state.players.every((player) => player.answer === ''));
    assert.equal((await ack(mod, 'answers:clear')).ok, true);
    await cleared;
    await clearedState;
  });

  await t.test('Antworten werden auf 200 Zeichen begrenzt', async () => {
    const dora = await env.player('Dora');
    await ack(dora, 'answer:set', 'x'.repeat(5000));
    assert.equal(env.bzzr.game.players.get(dora.playerId).answer.length, 200);
    assert.equal((await ack(dora, 'answer:set', { evil: true })).ok, false);
  });
});
