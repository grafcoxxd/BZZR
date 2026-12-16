'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { startServer, ack, waitFor, tempDir } = require('./helpers');
const { AudioRelay, CLUSTER_ID } = require('../lib/audio-relay');

function roundPayload(round, changes = {}) {
  return {
    name: round.name,
    targetTerm: round.targetTerm,
    bonusHintText: round.bonusHintText,
    hints: round.hints.map((hint) => ({ ...hint })),
    ...changes
  };
}

test('TipIt: Münzen und Hinweiszuweisung', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());
  const mod = await env.moderator();
  const anna = await env.player('Anna');
  const ben = await env.player('Ben');
  const game = env.bzzr.game;
  const hints = () => game.activeRound().hints; // Kosten: 1–10 (Nummer = Preis)
  const coins = (socket) => game.players.get(socket.playerId).coins;

  await t.test('Neue Spieler starten mit 15 Münzen', () => {
    assert.equal(coins(anna), 15);
    assert.equal(coins(ben), 15);
  });

  await t.test('Zuweisung zieht die Kosten ab und meldet Erfolg', async () => {
    const result = await ack(mod, 'tipit:assign', { playerId: anna.playerId, hintUid: hints()[8].uid });
    assert.equal(result.ok, true);
    assert.match(result.message, /Hinweis #9 .* an Anna vergeben \(−9 Münzen\)/);
    assert.equal(coins(anna), 6);
  });

  await t.test('Bereits vergebene Hinweise werden mit Begründung abgelehnt', async () => {
    const result = await ack(mod, 'tipit:assign', { playerId: ben.playerId, hintUid: hints()[8].uid });
    assert.equal(result.ok, false);
    assert.equal(result.error, 'Dieser Hinweis wurde bereits an Anna vergeben.');
  });

  await t.test('Maximal zwei Hinweise pro Spieler', async () => {
    assert.equal((await ack(mod, 'tipit:assign', { playerId: anna.playerId, hintUid: hints()[0].uid })).ok, true);
    const result = await ack(mod, 'tipit:assign', { playerId: anna.playerId, hintUid: hints()[1].uid });
    assert.equal(result.ok, false);
    assert.equal(result.error, 'Anna hat bereits 2 Hinweise.');
    assert.equal(coins(anna), 5);
  });

  await t.test('Zu wenig Münzen wird verständlich abgelehnt', async () => {
    game.players.get(ben.playerId).coins = 4;
    const result = await ack(mod, 'tipit:assign', { playerId: ben.playerId, hintUid: hints()[9].uid });
    assert.equal(result.ok, false);
    assert.equal(result.error, 'Nicht genügend Münzen: Ben hat 4, Hinweis #10 kostet 10.');
    assert.equal(coins(ben), 4);
  });

  await t.test('Gleichzeitige Zuweisungen desselben Hinweises: genau eine gewinnt', async () => {
    game.players.get(ben.playerId).coins = 15;
    const third = await env.player('Carla');
    const results = await Promise.all([
      ack(mod, 'tipit:assign', { playerId: ben.playerId, hintUid: hints()[2].uid }),
      ack(mod, 'tipit:assign', { playerId: third.playerId, hintUid: hints()[2].uid })
    ]);
    assert.equal(results.filter((result) => result.ok).length, 1);
    assert.equal(game.tipit.purchases.filter((purchase) => purchase.hintUid === hints()[2].uid).length, 1);
  });

  await t.test('Richtige Antwort: übrige Münzen werden zu Punkten, nur einmal pro Set', async () => {
    const player = game.players.get(anna.playerId);
    const result = await ack(mod, 'tipit:correct', anna.playerId);
    assert.equal(result.ok, true);
    assert.equal(result.points, 5);
    assert.equal(player.tipitPoints, 5);
    assert.equal(coins(anna), 5, 'Münzen bleiben bis zum nächsten Set stehen');
    assert.equal((await ack(mod, 'tipit:correct', anna.playerId)).ok, false, 'Zweite Wertung im selben Set');
    const state = await new Promise((resolve) => { anna.once('state', resolve); game.changed({ save: false }); });
    const me = state.players.find((p) => p.id === anna.playerId);
    assert.equal(me.tipitPoints, 5);
    assert.equal(me.solvedPoints, 5);
  });

  await t.test('Wer gelöst hat, bekommt keine Hinweise mehr', async () => {
    await ack(mod, 'tipit:unassign', hints()[8].uid);
    const result = await ack(mod, 'tipit:assign', { playerId: anna.playerId, hintUid: hints()[8].uid });
    assert.equal(result.ok, false);
    assert.equal(result.error, 'Anna hat den Begriff schon gelöst.');
    await ack(mod, 'tipit:assign', { playerId: ben.playerId, hintUid: hints()[3].uid });
  });

  await t.test('Wertung kann zurückgenommen werden', async () => {
    const player = game.players.get(anna.playerId);
    assert.equal((await ack(mod, 'tipit:uncorrect', anna.playerId)).ok, true);
    assert.equal(player.tipitPoints, 0);
    assert.equal(game.solvedEntry(anna.playerId), null);
    assert.equal((await ack(mod, 'tipit:uncorrect', anna.playerId)).ok, false);
    player.coins = 9;
    assert.equal((await ack(mod, 'tipit:correct', anna.playerId)).points, 9);
  });

  await t.test('Zuweisung zurücknehmen erstattet die bezahlten Münzen', async () => {
    const before = coins(anna);
    assert.equal((await ack(mod, 'tipit:unassign', hints()[0].uid)).ok, true);
    assert.equal(coins(anna), before + 1);
    assert.equal(game.purchasesOf(anna.playerId).length, 0);
  });

  await t.test('Punkte zurücksetzen', async () => {
    assert.equal((await ack(mod, 'tipit:reset-points')).ok, true);
    for (const player of game.players.values()) assert.equal(player.tipitPoints, 0);
  });

  await t.test('Münzen-Reset setzt alle auf 15', async () => {
    assert.equal((await ack(mod, 'tipit:reset-coins')).ok, true);
    for (const player of game.players.values()) assert.equal(player.coins, 15);
  });
});

test('TipIt: Speichern erhält Käufe, Reset ist eine bewusste Aktion', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());
  const mod = await env.moderator();
  const anna = await env.player('Anna');
  const game = env.bzzr.game;
  const round = game.activeRound();
  await ack(mod, 'tipit:assign', { playerId: anna.playerId, hintUid: round.hints[4].uid });
  await ack(mod, 'tipit:bonus', true);

  await t.test('Speichern des aktiven Sets lässt gekaufte Hinweise und Münzen unverändert', async () => {
    const result = await ack(mod, 'tipit:round-save', {
      roundId: round.id,
      revision: round.revision,
      data: roundPayload(round, { targetTerm: 'Neuer Begriff' })
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.changedPurchased, []);
    assert.equal(game.purchasesOf(anna.playerId).length, 1);
    assert.equal(game.players.get(anna.playerId).coins, 10);
    assert.equal(game.tipit.bonusRevealed, true, 'Aufgedeckter Bonus bleibt aufgedeckt');
    assert.equal(game.activeRound().targetTerm, 'Neuer Begriff');
  });

  await t.test('Geänderte, bereits gekaufte Hinweise werden gemeldet und beim Käufer aktualisiert', async () => {
    const current = game.activeRound();
    const data = roundPayload(current);
    data.hints[4].text = 'Korrigierter Text';
    const annaState = waitFor(anna, 'state', (state) => state.me && state.me.hints[0] && state.me.hints[0].text === 'Korrigierter Text');
    const result = await ack(mod, 'tipit:round-save', { roundId: current.id, revision: current.revision, data });
    assert.equal(result.ok, true);
    assert.deepEqual(result.changedPurchased, [{ index: 5, owner: 'Anna' }]);
    await annaState;
  });

  await t.test('Veraltete Revision wird als Konflikt abgelehnt (kein stilles Überschreiben)', async () => {
    const current = game.activeRound();
    const result = await ack(mod, 'tipit:round-save', { roundId: current.id, revision: current.revision - 1, data: roundPayload(current) });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'conflict');
  });

  await t.test('Ungültige Set-Daten werden abgelehnt', async () => {
    const current = game.activeRound();
    const bad = [
      { ...roundPayload(current), hints: current.hints.slice(0, 9) },
      { ...roundPayload(current), hints: current.hints.map((hint, i) => (i === 0 ? { ...hint, cost: -1 } : hint)) },
      { ...roundPayload(current), hints: current.hints.map((hint, i) => (i === 0 ? { ...hint, cost: '5' + 'x' } : hint)) },
      { ...roundPayload(current), hints: current.hints.map((hint, i) => (i === 0 ? { ...hint, uid: 'fremdeuid123' } : hint)) },
      { ...roundPayload(current), targetTerm: { $gt: '' } }
    ];
    for (const data of bad) {
      const result = await ack(mod, 'tipit:round-save', { roundId: current.id, revision: current.revision, data });
      assert.equal(result.ok, false, JSON.stringify(data).slice(0, 80));
    }
  });

  await t.test('Runde neu starten: alle wieder 15 Münzen, Punkte bleiben', async () => {
    await ack(mod, 'tipit:correct', anna.playerId);
    await ack(anna, 'answer:set', 'Tipp');
    const result = await ack(mod, 'tipit:reset-round');
    assert.equal(result.ok, true);
    const player = game.players.get(anna.playerId);
    assert.equal(player.coins, 15);
    assert.equal(player.tipitPoints, 10);
    assert.equal(player.answer, '');
    assert.equal(game.tipit.purchases.length, 0);
    assert.equal(game.tipit.solved.length, 0);
    assert.equal(game.tipit.bonusRevealed, false);
  });
});

test('TipIt: Set-Verwaltung', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());
  const mod = await env.moderator();
  const game = env.bzzr.game;
  const firstId = game.activeRound().id;

  await t.test('Moderator erhält die Sets, neue Sets werden explizit angelegt', async () => {
    const rounds = waitFor(mod, 'tipit:rounds', (data) => data.rounds.length === 2);
    const result = await ack(mod, 'tipit:round-create');
    assert.equal(result.ok, true);
    const data = await rounds;
    assert.equal(data.rounds[1].id, result.roundId);
    assert.equal(data.rounds[1].label, 'Set 2');
  });

  await t.test('Sets können umbenannt werden', async () => {
    const round = game.tipit.rounds[1];
    const result = await ack(mod, 'tipit:round-save', { roundId: round.id, revision: round.revision, data: roundPayload(round, { name: 'Filme' }) });
    assert.equal(result.ok, true);
    assert.equal(game.roundsForModerator().rounds[1].label, 'Filme');
  });

  await t.test('Das aktive Set kann nicht gelöscht werden', async () => {
    const result = await ack(mod, 'tipit:round-delete', firstId);
    assert.equal(result.ok, false);
    assert.match(result.error, /aktive Set/);
  });

  await t.test('Aktivieren startet das Set: 15 Münzen für alle, Punkte bleiben', async () => {
    const anna = await env.player('Anna');
    await ack(mod, 'tipit:assign', { playerId: anna.playerId, hintUid: game.activeRound().hints[0].uid });
    const secondId = game.tipit.rounds[1].id;
    assert.equal((await ack(mod, 'tipit:round-activate', secondId)).ok, true);
    assert.equal(game.tipit.activeRoundId, secondId);
    assert.equal(game.tipit.purchases.length, 0);
    assert.equal(game.players.get(anna.playerId).coins, 15);
    const again = await ack(mod, 'tipit:round-activate', secondId);
    assert.equal(again.unchanged, true, 'Erneutes Aktivieren des aktiven Sets setzt nichts zurück');
  });

  await t.test('Inaktive Sets können gelöscht werden, das letzte bleibt', async () => {
    assert.equal((await ack(mod, 'tipit:round-delete', firstId)).ok, true);
    assert.equal(game.tipit.rounds.length, 1);
    assert.equal((await ack(mod, 'tipit:round-delete', game.tipit.rounds[0].id)).ok, false);
  });
});

const SAMPLE = `# Kommentar
Set: Antikes Rom
Begriff: Kolosseum
Bonus: Steht heute noch mitten in Rom
${Array.from({ length: 10 }, (_, i) => `${i + 1}. Titel ${i + 1}: Text ${i + 1}: mit Doppelpunkt`).join('\n')}

Set: Kaputt
Begriff: Etwas
1. Nur Titel ohne Doppelpunkt
3. A: B
3. A: B
12. Zu: hoch
Unsinn
`;

test('TipIt: Sets aus Textdatei übernehmen', async (t) => {
  const env = await startServer();
  t.after(() => env.stop());
  const mod = await env.moderator();
  const game = env.bzzr.game;

  await t.test('Vorschau meldet gute Sets und Fehler mit Zeilennummer, ändert nichts', async () => {
    const result = await ack(mod, 'tipit:import', { text: SAMPLE });
    assert.equal(result.ok, true);
    assert.deepEqual(result.sets, [{ name: 'Antikes Rom', targetTerm: 'Kolosseum' }]);
    const lines = result.errors.map((error) => `${error.set}|${error.line}|${error.message}`);
    assert.ok(lines.includes('Kaputt|18|Bei Hinweis 1 fehlt der Doppelpunkt zwischen Titel und Text.'), lines.join('\n'));
    assert.ok(lines.includes('Kaputt|20|Hinweis 3 steht doppelt.'));
    assert.ok(lines.includes('Kaputt|21|Es gibt nur die Hinweise 1 bis 10.'));
    assert.ok(lines.includes('Kaputt|22|Diese Zeile wurde nicht verstanden.'));
    assert.ok(lines.some((line) => line.startsWith('Kaputt|16|Hinweise 1, 2, 4')));
    assert.equal(game.tipit.rounds.length, 1);
  });

  await t.test('Übernehmen legt nur fehlerfreie Sets neu an, mit Preis = Nummer', async () => {
    const result = await ack(mod, 'tipit:import', { text: SAMPLE, apply: true });
    assert.equal(result.imported, 1);
    const round = game.tipit.rounds[1];
    assert.equal(round.name, 'Antikes Rom');
    assert.equal(round.bonusHintText, 'Steht heute noch mitten in Rom');
    assert.deepEqual(round.hints.map((hint) => hint.cost), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    assert.equal(round.hints[6].title, 'Titel 7');
    assert.equal(round.hints[6].text, 'Text 7: mit Doppelpunkt');
    await ack(mod, 'tipit:import', { text: SAMPLE, apply: true });
    assert.equal(game.tipit.rounds.length, 3, 'Gleicher Name überschreibt nicht');
  });

  await t.test('Name ist freiwillig: Sets beginnen mit „Begriff:“', async () => {
    const hints = Array.from({ length: 10 }, (_, i) => `${i + 1}. T: X`).join('\n');
    const text = `Begriff: Mond\n${hints}\nBegriff: Mars\nName: Weltraum\nBonus: Rot\n${hints}\nName: Tiere\nBegriff: Maus\n${hints}`;
    const before = game.tipit.rounds.length;
    const result = await ack(mod, 'tipit:import', { text, apply: true });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.sets, [
      { name: '', targetTerm: 'Mond' },
      { name: 'Weltraum', targetTerm: 'Mars' },
      { name: 'Tiere', targetTerm: 'Maus' }
    ]);
    const round = game.tipit.rounds[before];
    assert.equal(game.roundsForModerator().rounds[before].label, 'Mond', 'Moderation sieht den Begriff in der Liste');
    await ack(mod, 'tipit:round-activate', round.id);
    const view = game.snapshotFor({ isMod: false, playerId: null });
    assert.equal(view.tipit.roundLabel, `Set ${before + 1}`);
    assert.equal(JSON.stringify(view).includes('Mond'), false, 'Begriff bleibt für Spieler geheim');
  });

  await t.test('Windows-Zeilenenden, BOM und Fehlerfälle', async () => {
    const crlf = '\uFEFF' + SAMPLE.split('Set: Kaputt')[0].replace(/\n/g, '\r\n');
    assert.equal((await ack(mod, 'tipit:import', { text: crlf })).sets.length, 1);
    assert.equal((await ack(mod, 'tipit:import', { text: '1. A: B' })).errors[0].message, 'Vor dieser Zeile fehlt „Begriff:“.');
    assert.equal((await ack(mod, 'tipit:import', { text: '' })).errors[0].message, 'In der Datei wurde kein Set gefunden.');
    assert.equal((await ack(mod, 'tipit:import', { text: 'x'.repeat(300 * 1024) })).ok, false);
    assert.equal((await ack(mod, 'tipit:import', { text: 'Set: A', apply: true })).ok, false);
  });

  await t.test('Nur für den Moderator', async () => {
    const anna = await env.player('Anna');
    assert.equal((await ack(anna, 'tipit:import', { text: SAMPLE, apply: true })).code, 'unauthorized');
  });
});

test('Persistenz: Sets, Spielstand und Migration alter Daten', async (t) => {
  await t.test('Altes Datenformat wird übernommen und gesichert', async () => {
    const dataDir = tempDir();
    const legacy = {
      rounds: [
        { targetTerm: 'Elefant', bonusHintText: 'Groß', hints: Array.from({ length: 10 }, (_, i) => ({ id: i + 1, title: `T${i}`, text: `X${i}`, cost: i })) },
        { targetTerm: 'Maus', bonusHintText: 'Klein', hints: [] }
      ],
      activeRoundIndex: 1
    };
    fs.writeFileSync(path.join(dataDir, 'tipit-rounds.json'), JSON.stringify(legacy));
    const env = await startServer({ dataDir });
    const game = env.bzzr.game;
    assert.equal(game.tipit.rounds.length, 2);
    assert.equal(game.tipit.rounds[0].targetTerm, 'Elefant');
    assert.equal(game.tipit.rounds[0].hints[3].text, 'X3');
    assert.equal(game.tipit.rounds[0].hints[3].cost, 3);
    assert.equal(game.activeRound().targetTerm, 'Maus');
    assert.equal(game.tipit.rounds[1].hints.length, 10, 'Fehlende Hinweise werden mit Standardwerten ergänzt');
    const files = fs.readdirSync(dataDir);
    assert.ok(files.some((file) => file.startsWith('tipit-rounds.backup-')), 'Sicherung der alten Datei fehlt');
    const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'tipit-rounds.json'), 'utf8'));
    assert.equal(saved.version, 2);
    assert.equal(saved.activeRoundIndex, 1, 'Abwärtskompatibles Feld bleibt erhalten');
    await env.stop();
  });

  await t.test('Spielstand übersteht einen Server-Neustart', async (t) => {
    const dataDir = tempDir();
    const first = await startServer({ dataDir });
    const mod = await first.moderator();
    const anna = await first.player('Anna');
    await ack(anna, 'buzzer:press');
    await ack(mod, 'buzzer:correct', 7);
    const hint = first.bzzr.game.activeRound().hints[2];
    await ack(mod, 'tipit:assign', { playerId: anna.playerId, hintUid: hint.uid });
    await ack(mod, 'tipit:correct', anna.playerId);
    await first.stop();

    const second = await startServer({ dataDir });
    t.after(() => second.stop());
    const player = second.bzzr.game.players.get(anna.playerId);
    assert.equal(player.score, 7);
    assert.equal(player.coins, 12);
    assert.equal(player.tipitPoints, 12);
    assert.equal(second.bzzr.game.solvedEntry(anna.playerId).points, 12);
    assert.equal(second.bzzr.game.purchasesOf(anna.playerId)[0].hintUid, hint.uid);
    const socket = second.client();
    await new Promise((resolve) => socket.once('connect', resolve));
    assert.equal((await ack(socket, 'player:resume', { token: anna.token })).ok, true);
  });
});

test('Audio-Relay: Einstieg mitten im Stream mit begrenztem Speicher', () => {
  const relay = new AudioRelay();
  assert.equal(relay.catchup(), null);
  relay.start('socket-1');
  const header = Buffer.from('1a45dfa3-HEADER-');
  relay.push(header);
  assert.equal(relay.catchup(), null, 'Ohne Cluster gibt es noch keinen Einstiegspunkt');

  const cluster = (payload) => Buffer.concat([CLUSTER_ID, Buffer.from(payload)]);
  relay.push(cluster('A1'));
  relay.push(Buffer.from('A2'));
  assert.deepEqual(relay.catchup(), Buffer.concat([header, cluster('A1'), Buffer.from('A2')]));

  // Cluster-ID über zwei Chunks verteilt
  const next = cluster('B1');
  relay.push(next.subarray(0, 2));
  relay.push(next.subarray(2));
  assert.deepEqual(relay.catchup(), Buffer.concat([header, next]), 'Neuer Cluster ersetzt den alten Puffer');

  // Der Puffer wächst nicht unbegrenzt
  for (let i = 0; i < 40; i += 1) relay.push(Buffer.alloc(64 * 1024, 1));
  assert.equal(relay.catchup(), null);
  assert.ok(relay.current.length < 1024 * 1024 + 64 * 1024);
  relay.push(cluster('C1'));
  assert.deepEqual(relay.catchup(), Buffer.concat([header, cluster('C1')]));

  // Neustart beginnt mit leerem Zustand und neuer ID
  const oldId = relay.streamId;
  relay.start('socket-1');
  assert.notEqual(relay.streamId, oldId);
  assert.equal(relay.catchup(), null);
  relay.stop();
  assert.equal(relay.live, false);
});
