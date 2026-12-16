'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const { RULES, LIMITS } = require('./config');
const { cleanText, cleanLiveText, toInt, clampInt, isPlainObject, isId } = require('./validate');
const { parseTipitSets } = require('./tipit-import');

const PLAYER_COLORS = ['#FCD34D', '#4ADE80', '#6EE7B7', '#A78BFA', '#F87171', '#38BDF8', '#FB923C', '#2DD4BF', '#9CA3AF'];

const fail = (error, extra = {}) => ({ ok: false, error, ...extra });
const randomId = (bytes = 9) => crypto.randomBytes(bytes).toString('base64url');
const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');
const normalizeName = (name) => name.toLocaleLowerCase('de-DE');

function defaultHints() {
  return RULES.TIPIT_DEFAULT_COSTS.map((cost, index) => ({
    uid: randomId(),
    title: `Hinweis ${index + 1}`,
    text: `Tipp ${index + 1}`,
    cost
  }));
}

function createRound(name = '') {
  return {
    id: randomId(),
    name,
    targetTerm: '',
    bonusHintText: RULES.TIPIT_DEFAULT_BONUS_TEXT,
    hints: defaultHints(),
    revision: 1
  };
}

// Bringt eine gespeicherte Runde (alt oder neu) in das aktuelle Format.
// Alte Sets ohne IDs/Namen bleiben inhaltlich vollständig erhalten.
function normalizeStoredRound(raw) {
  const round = createRound();
  if (!isPlainObject(raw)) return round;
  if (isId(raw.id)) round.id = raw.id;
  round.name = cleanText(raw.name, LIMITS.ROUND_NAME) || '';
  round.targetTerm = cleanText(raw.targetTerm, LIMITS.TARGET_TERM) ?? '';
  round.bonusHintText = cleanText(raw.bonusHintText, LIMITS.BONUS_TEXT) ?? RULES.TIPIT_DEFAULT_BONUS_TEXT;
  round.revision = toInt(raw.revision, 1, Number.MAX_SAFE_INTEGER) || 1;
  const storedHints = Array.isArray(raw.hints) ? raw.hints : [];
  round.hints = round.hints.map((fallback, index) => {
    const stored = storedHints[index];
    if (!isPlainObject(stored)) return fallback;
    return {
      uid: isId(stored.uid) ? stored.uid : fallback.uid,
      title: cleanText(stored.title, LIMITS.HINT_TITLE) || `Hinweis ${index + 1}`,
      text: cleanText(stored.text, LIMITS.HINT_TEXT) ?? '',
      cost: clampInt(stored.cost, 0, LIMITS.HINT_COST_MAX, RULES.TIPIT_DEFAULT_COSTS[index])
    };
  });
  return round;
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

function readJson(file, logger) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') logger.error(`${path.basename(file)} konnte nicht gelesen werden:`, error.message);
    return null;
  }
}

class Game extends EventEmitter {
  constructor({ dataDir, offlinePlayerMinutes = 120, logger = console, persist = true } = {}) {
    super();
    this.logger = logger;
    this.persist = persist && Boolean(dataDir);
    this.roundsFile = dataDir ? path.join(dataDir, 'tipit-rounds.json') : null;
    this.stateFile = dataDir ? path.join(dataDir, 'game-state.json') : null;
    this.offlinePlayerMs = Math.max(0, offlinePlayerMinutes) * 60 * 1000;

    this.players = new Map(); // id -> Spieler
    this.socketToPlayer = new Map(); // socketId -> playerId
    this.buzzer = { locked: false, winnerId: null };
    this.question = '';
    this.image = null; // { id, mime, data }
    this.tipit = {
      rounds: [],
      activeRoundId: null,
      purchases: [], // { playerId, hintUid, cost }
      solved: [], // { playerId, points } – richtig geraten in diesem Set
      bonusRevealed: false,
      answersRevealed: false
    };
    this.roundsRevision = 1;
    this.saveTimer = null;

    this.loadRounds();
    this.loadGameState();
  }

  // ---------------------------------------------------------------- Persistenz
  loadRounds() {
    const saved = this.roundsFile ? readJson(this.roundsFile, this.logger) : null;
    const rawRounds = saved && Array.isArray(saved.rounds) ? saved.rounds.slice(0, LIMITS.MAX_ROUNDS) : [];
    this.tipit.rounds = rawRounds.length ? rawRounds.map(normalizeStoredRound) : [createRound()];

    const ids = new Set();
    for (const round of this.tipit.rounds) {
      while (ids.has(round.id)) round.id = randomId();
      ids.add(round.id);
    }

    let active = saved && this.tipit.rounds.find((round) => round.id === saved.activeRoundId);
    if (!active && saved) {
      const index = clampInt(saved.activeRoundIndex, 0, this.tipit.rounds.length - 1, 0);
      active = this.tipit.rounds[index];
    }
    this.tipit.activeRoundId = (active || this.tipit.rounds[0]).id;

    // Neu erzeugte Sets sofort speichern, damit die Hinweis-IDs Neustarts überdauern.
    if (!saved && this.persist) this.saveRounds();

    // Altes Format (ohne stabile IDs) einmalig sichern, bevor es im neuen Format gespeichert wird.
    if (saved && this.persist && saved.version !== 2) {
      const backup = this.roundsFile.replace(/\.json$/, `.backup-${Date.now()}.json`);
      try {
        fs.copyFileSync(this.roundsFile, backup);
        this.logger.log(`Alte TipIt-Sets gesichert unter: ${backup}`);
        this.saveRounds();
      } catch (error) {
        this.logger.error('Sicherung der alten TipIt-Sets fehlgeschlagen:', error.message);
      }
    }
  }

  saveRounds() {
    if (!this.persist) return;
    const activeIndex = this.tipit.rounds.findIndex((round) => round.id === this.tipit.activeRoundId);
    try {
      writeJsonAtomic(this.roundsFile, {
        version: 2,
        activeRoundId: this.tipit.activeRoundId,
        // Abwärtskompatible Felder (activeRoundIndex, hints[].id), damit ältere Versionen die Datei lesen können.
        activeRoundIndex: Math.max(0, activeIndex),
        rounds: this.tipit.rounds.map((round) => ({
          ...round,
          hints: round.hints.map((hint, index) => ({ id: index + 1, ...hint }))
        }))
      });
    } catch (error) {
      this.logger.error('TipIt-Sets konnten nicht gespeichert werden:', error.message);
    }
  }

  loadGameState() {
    const saved = this.stateFile ? readJson(this.stateFile, this.logger) : null;
    if (!saved || saved.version !== 1) return;
    const players = Array.isArray(saved.players) ? saved.players.slice(0, RULES.MAX_PLAYERS) : [];
    for (const raw of players) {
      const name = cleanText(raw && raw.name, LIMITS.NAME, { allowEmpty: false });
      if (!name || !isId(raw.id) || typeof raw.tokenHash !== 'string') continue;
      this.players.set(raw.id, {
        id: raw.id,
        tokenHash: raw.tokenHash,
        name,
        color: PLAYER_COLORS.includes(raw.color) ? raw.color : this.pickColor(),
        score: clampInt(raw.score, 0, RULES.MAX_SCORE, 0),
        coins: clampInt(raw.coins, 0, RULES.MAX_SCORE, RULES.TIPIT_START_COINS),
        tipitPoints: clampInt(raw.tipitPoints, 0, RULES.MAX_SCORE, 0),
        answer: cleanLiveText(raw.answer, LIMITS.ANSWER) || '',
        sockets: new Set(),
        lastSeen: Date.now()
      });
    }
    const activeRound = this.activeRound();
    if (Array.isArray(saved.purchases)) {
      for (const purchase of saved.purchases) {
        if (!purchase || !this.players.has(purchase.playerId)) continue;
        if (!activeRound.hints.some((hint) => hint.uid === purchase.hintUid)) continue;
        if (this.tipit.purchases.some((entry) => entry.hintUid === purchase.hintUid)) continue;
        this.tipit.purchases.push({
          playerId: purchase.playerId,
          hintUid: purchase.hintUid,
          cost: clampInt(purchase.cost, 0, LIMITS.HINT_COST_MAX, 0)
        });
      }
    }
    if (Array.isArray(saved.solved)) {
      for (const entry of saved.solved) {
        if (!entry || !this.players.has(entry.playerId) || this.solvedEntry(entry.playerId)) continue;
        this.tipit.solved.push({ playerId: entry.playerId, points: clampInt(entry.points, 0, RULES.MAX_SCORE, 0) });
      }
    }
    this.tipit.bonusRevealed = saved.bonusRevealed === true;
    this.tipit.answersRevealed = saved.answersRevealed === true;
    this.question = cleanText(saved.question, LIMITS.QUESTION) || '';
  }

  scheduleSave() {
    if (!this.persist || this.saveTimer) return;
    this.saveTimer = setTimeout(() => this.flushSave(), 800);
    this.saveTimer.unref?.();
  }

  flushSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = null;
    if (!this.persist) return;
    try {
      writeJsonAtomic(this.stateFile, {
        version: 1,
        players: [...this.players.values()].map(({ id, tokenHash, name, color, score, coins, tipitPoints, answer }) => ({ id, tokenHash, name, color, score, coins, tipitPoints, answer })),
        purchases: this.tipit.purchases,
        solved: this.tipit.solved,
        bonusRevealed: this.tipit.bonusRevealed,
        answersRevealed: this.tipit.answersRevealed,
        question: this.question
      });
    } catch (error) {
      this.logger.error('Spielstand konnte nicht gespeichert werden:', error.message);
    }
  }

  changed({ rounds = false, save = true } = {}) {
    if (rounds) {
      this.roundsRevision += 1;
      this.saveRounds();
    }
    if (save) this.scheduleSave();
    this.emit('change', { rounds });
  }

  // ------------------------------------------------------------------ Spieler
  pickColor() {
    const used = new Set([...this.players.values()].map((player) => player.color));
    const free = PLAYER_COLORS.filter((color) => !used.has(color));
    const pool = free.length ? free : PLAYER_COLORS;
    return pool[crypto.randomInt(pool.length)];
  }

  findPlayerByName(name) {
    const key = normalizeName(name);
    return [...this.players.values()].find((player) => normalizeName(player.name) === key) || null;
  }

  playerForSocket(socketId) {
    const id = this.socketToPlayer.get(socketId);
    return id ? this.players.get(id) || null : null;
  }

  attachSocket(player, socketId) {
    const previous = this.playerForSocket(socketId);
    if (previous && previous !== player) previous.sockets.delete(socketId);
    player.sockets.add(socketId);
    player.lastSeen = Date.now();
    this.socketToPlayer.set(socketId, player.id);
  }

  join(rawName, socketId) {
    const name = cleanText(rawName, LIMITS.NAME, { allowEmpty: false });
    if (!name) return fail('Bitte gib einen Namen ein.');

    const token = randomId(24);
    const existing = this.findPlayerByName(name);
    if (existing) {
      if (existing.sockets.size > 0 && !(existing.sockets.size === 1 && existing.sockets.has(socketId))) {
        return fail(`Der Name „${existing.name}“ ist bereits vergeben. Bitte wähle einen anderen.`, { code: 'name-taken' });
      }
      // Offline-Spieler mit diesem Namen: Platz (inkl. Punkte) wird übernommen,
      // z. B. nach Geräte- oder Browserwechsel.
      existing.tokenHash = hashToken(token);
      this.attachSocket(existing, socketId);
      this.changed();
      return { ok: true, playerId: existing.id, name: existing.name, token, rejoined: true };
    }

    if (this.players.size >= RULES.MAX_PLAYERS) {
      return fail(`Das Spiel ist voll (${RULES.MAX_PLAYERS}/${RULES.MAX_PLAYERS} Plätze). Bitte den Moderator, einen Platz freizugeben.`, { code: 'full' });
    }

    const player = {
      id: randomId(),
      tokenHash: hashToken(token),
      name,
      color: this.pickColor(),
      score: 0,
      coins: RULES.TIPIT_START_COINS,
      tipitPoints: 0,
      answer: '',
      sockets: new Set(),
      lastSeen: Date.now()
    };
    this.players.set(player.id, player);
    this.attachSocket(player, socketId);
    this.changed();
    return { ok: true, playerId: player.id, name: player.name, token };
  }

  resume(token, socketId) {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return fail('Sitzung ungültig.', { code: 'unknown' });
    const tokenHash = hashToken(token);
    const player = [...this.players.values()].find((entry) => entry.tokenHash === tokenHash);
    if (!player) return fail('Deine Sitzung ist abgelaufen. Bitte tritt erneut bei.', { code: 'unknown' });
    this.attachSocket(player, socketId);
    this.changed({ save: false });
    return { ok: true, playerId: player.id, name: player.name };
  }

  leave(socketId) {
    const player = this.playerForSocket(socketId);
    if (!player) return fail('Du bist keinem Spiel beigetreten.');
    this.removePlayer(player.id);
    return { ok: true };
  }

  disconnectSocket(socketId) {
    const player = this.playerForSocket(socketId);
    this.socketToPlayer.delete(socketId);
    if (!player) return;
    player.sockets.delete(socketId);
    player.lastSeen = Date.now();
    this.changed({ save: false });
  }

  removePlayer(playerId) {
    const player = this.players.get(playerId);
    if (!player) return fail('Spieler nicht gefunden.');
    this.players.delete(playerId);
    for (const socketId of player.sockets) this.socketToPlayer.delete(socketId);
    this.tipit.purchases = this.tipit.purchases.filter((purchase) => purchase.playerId !== playerId);
    this.tipit.solved = this.tipit.solved.filter((entry) => entry.playerId !== playerId);
    if (this.buzzer.winnerId === playerId) this.buzzer = { locked: false, winnerId: null };
    this.changed();
    return { ok: true, socketIds: [...player.sockets], name: player.name };
  }

  pruneOfflinePlayers(now = Date.now()) {
    if (!this.offlinePlayerMs) return [];
    const removed = [];
    for (const player of [...this.players.values()]) {
      if (player.sockets.size === 0 && now - player.lastSeen > this.offlinePlayerMs) {
        this.removePlayer(player.id);
        removed.push(player.name);
      }
    }
    return removed;
  }

  adjustPlayer(playerId, field, delta) {
    const player = this.players.get(playerId);
    if (!player) return fail('Spieler nicht gefunden.');
    if (field !== 'score' && field !== 'coins' && field !== 'tipitPoints') return fail('Ungültiger Wert.');
    const step = toInt(delta, -100, 100);
    if (step === null || step === 0) return fail('Ungültige Änderung.');
    const next = clampInt(player[field] + step, 0, RULES.MAX_SCORE, player[field]);
    if (next === player[field]) return fail(field === 'coins' ? 'Münzen können nicht negativ werden.' : 'Punkte können nicht negativ werden.');
    player[field] = next;
    this.changed();
    return { ok: true };
  }

  setAnswer(socketId, rawText) {
    const player = this.playerForSocket(socketId);
    if (!player) return fail('Du bist keinem Spiel beigetreten.');
    const text = cleanLiveText(rawText, LIMITS.ANSWER);
    if (text === null) return fail('Ungültige Antwort.');
    if (text === player.answer) return { ok: true, unchanged: true };
    player.answer = text;
    this.scheduleSave();
    this.emit('answer', { playerId: player.id, answer: text });
    return { ok: true };
  }

  clearAnswers() {
    for (const player of this.players.values()) player.answer = '';
    this.changed();
    this.emit('answers-cleared');
    return { ok: true };
  }

  // ------------------------------------------------------------------- Buzzer
  pressBuzzer(socketId) {
    const player = this.playerForSocket(socketId);
    if (!player) return fail('Du bist keinem Spiel beigetreten.');
    if (this.buzzer.locked) return fail('Der Buzzer ist bereits gesperrt.', { code: 'locked' });
    this.buzzer = { locked: true, winnerId: player.id };
    this.changed({ save: false });
    this.emit('fx', { type: 'buzz', playerId: player.id });
    return { ok: true };
  }

  unlockBuzzer() {
    this.buzzer = { locked: false, winnerId: null };
  }

  judgeCorrect(rawPoints) {
    if (!this.buzzer.locked) return fail('Niemand hat gebuzzert.');
    const points = toInt(rawPoints, RULES.BUZZER_MIN_POINTS, RULES.BUZZER_MAX_POINTS);
    if (points === null) return fail(`Bitte wähle zuerst eine Punktzahl (${RULES.BUZZER_MIN_POINTS}–${RULES.BUZZER_MAX_POINTS}).`);
    const winner = this.players.get(this.buzzer.winnerId);
    if (winner) winner.score = Math.min(RULES.MAX_SCORE, winner.score + points);
    this.unlockBuzzer();
    this.changed();
    this.emit('fx', { type: 'correct', playerId: winner ? winner.id : null });
    return { ok: true, name: winner ? winner.name : null, points };
  }

  judgeWrong() {
    if (!this.buzzer.locked) return fail('Niemand hat gebuzzert.');
    const winnerId = this.buzzer.winnerId;
    let rewarded = 0;
    for (const player of this.players.values()) {
      // Wie bisher: alle anderen (verbundenen) Spieler erhalten einen Punkt.
      if (player.id !== winnerId && player.sockets.size > 0) {
        player.score = Math.min(RULES.MAX_SCORE, player.score + RULES.WRONG_ANSWER_BONUS_FOR_OTHERS);
        rewarded += 1;
      }
    }
    this.unlockBuzzer();
    this.changed();
    this.emit('fx', { type: 'wrong', playerId: winnerId });
    return { ok: true, rewarded };
  }

  releaseBuzzer() {
    if (!this.buzzer.locked) return { ok: true, unchanged: true };
    this.unlockBuzzer();
    this.changed({ save: false });
    return { ok: true };
  }

  resetScores() {
    for (const player of this.players.values()) player.score = 0;
    this.changed();
    return { ok: true };
  }

  setQuestion(rawText) {
    const text = cleanText(rawText, LIMITS.QUESTION);
    if (text === null) return fail('Ungültige Frage.');
    this.question = text;
    this.changed();
    return { ok: true };
  }

  setImage(buffer, mime) {
    this.image = { id: randomId(12), mime, data: buffer };
    this.changed({ save: false });
    return { ok: true, imageId: this.image.id };
  }

  clearImage() {
    this.image = null;
    this.changed({ save: false });
    return { ok: true };
  }

  // ------------------------------------------------------------------- TipIt
  activeRound() {
    return this.tipit.rounds.find((round) => round.id === this.tipit.activeRoundId) || this.tipit.rounds[0];
  }

  findRound(roundId) {
    return this.tipit.rounds.find((round) => round.id === roundId) || null;
  }

  purchasesOf(playerId) {
    return this.tipit.purchases.filter((purchase) => purchase.playerId === playerId);
  }

  solvedEntry(playerId) {
    return this.tipit.solved.find((entry) => entry.playerId === playerId) || null;
  }

  // Neuer Start eines Sets: alle haben wieder die Startmünzen, nichts ist vergeben oder aufgedeckt.
  startSetFresh() {
    for (const player of this.players.values()) {
      player.coins = RULES.TIPIT_START_COINS;
      player.answer = '';
    }
    this.tipit.purchases = [];
    this.tipit.solved = [];
    this.tipit.bonusRevealed = false;
    this.tipit.answersRevealed = false;
    this.emit('answers-cleared');
  }

  assignHint(playerId, hintUid) {
    const player = this.players.get(playerId);
    if (!player) return fail('Spieler nicht gefunden.');
    const round = this.activeRound();
    const hintIndex = round.hints.findIndex((hint) => hint.uid === hintUid);
    if (hintIndex === -1) return fail('Hinweis nicht gefunden – wurde die Runde gewechselt?');
    const hint = round.hints[hintIndex];
    const existing = this.tipit.purchases.find((purchase) => purchase.hintUid === hintUid);
    if (existing) {
      const owner = this.players.get(existing.playerId);
      return fail(`Dieser Hinweis wurde bereits an ${owner ? owner.name : 'einen anderen Spieler'} vergeben.`);
    }
    if (this.solvedEntry(playerId)) return fail(`${player.name} hat den Begriff schon gelöst.`);
    if (this.purchasesOf(playerId).length >= RULES.TIPIT_MAX_HINTS_PER_PLAYER) {
      return fail(`${player.name} hat bereits ${RULES.TIPIT_MAX_HINTS_PER_PLAYER} Hinweise.`);
    }
    if (player.coins < hint.cost) {
      return fail(`Nicht genügend Münzen: ${player.name} hat ${player.coins}, Hinweis #${hintIndex + 1} kostet ${hint.cost}.`);
    }
    player.coins -= hint.cost;
    this.tipit.purchases.push({ playerId, hintUid, cost: hint.cost });
    this.changed();
    return { ok: true, message: `Hinweis #${hintIndex + 1} „${hint.title}“ an ${player.name} vergeben (−${hint.cost} ${hint.cost === 1 ? 'Münze' : 'Münzen'}).` };
  }

  unassignHint(hintUid) {
    const index = this.tipit.purchases.findIndex((purchase) => purchase.hintUid === hintUid);
    if (index === -1) return fail('Dieser Hinweis ist niemandem zugewiesen.');
    const [purchase] = this.tipit.purchases.splice(index, 1);
    const player = this.players.get(purchase.playerId);
    if (player) player.coins = Math.min(RULES.MAX_SCORE, player.coins + purchase.cost);
    this.changed();
    return { ok: true, message: player ? `Zuweisung zurückgenommen, ${player.name} erhält ${purchase.cost} ${purchase.cost === 1 ? 'Münze' : 'Münzen'} zurück.` : 'Zuweisung zurückgenommen.' };
  }

  // Richtig geraten: Die übrigen Münzen dieses Sets werden zu TipIt-Punkten.
  tipitCorrect(playerId) {
    const player = this.players.get(playerId);
    if (!player) return fail('Spieler nicht gefunden.');
    if (this.solvedEntry(playerId)) return fail(`${player.name} hat in diesem Set schon Punkte bekommen.`);
    const points = player.coins;
    player.tipitPoints = Math.min(RULES.MAX_SCORE, player.tipitPoints + points);
    this.tipit.solved.push({ playerId, points });
    this.changed();
    return { ok: true, points, message: `${player.name} hat es gelöst: +${points} ${points === 1 ? 'Punkt' : 'Punkte'}.` };
  }

  tipitUndoCorrect(playerId) {
    const player = this.players.get(playerId);
    const entry = this.solvedEntry(playerId);
    if (!player || !entry) return fail('Für diesen Spieler gibt es nichts zurückzunehmen.');
    player.tipitPoints = Math.max(0, player.tipitPoints - entry.points);
    this.tipit.solved = this.tipit.solved.filter((item) => item !== entry);
    this.changed();
    return { ok: true, message: `Wertung für ${player.name} zurückgenommen (−${entry.points}).` };
  }

  resetTipitPoints() {
    for (const player of this.players.values()) player.tipitPoints = 0;
    this.changed();
    return { ok: true };
  }

  setBonusRevealed(revealed) {
    if (typeof revealed !== 'boolean') return fail('Ungültiger Wert.');
    this.tipit.bonusRevealed = revealed;
    this.changed();
    return { ok: true };
  }

  setAnswersRevealed(revealed) {
    if (typeof revealed !== 'boolean') return fail('Ungültiger Wert.');
    this.tipit.answersRevealed = revealed;
    this.changed();
    return { ok: true };
  }

  // Startet das aktive Set neu. Bereits vergebene TipIt-Punkte bleiben bestehen.
  resetTipitRound() {
    this.startSetFresh();
    this.changed();
    return { ok: true };
  }

  resetCoins() {
    for (const player of this.players.values()) player.coins = RULES.TIPIT_START_COINS;
    this.changed();
    return { ok: true };
  }

  createTipitRound() {
    if (this.tipit.rounds.length >= LIMITS.MAX_ROUNDS) return fail(`Maximal ${LIMITS.MAX_ROUNDS} Sets möglich.`);
    const round = createRound();
    this.tipit.rounds.push(round);
    this.changed({ rounds: true, save: false });
    return { ok: true, roundId: round.id };
  }

  saveTipitRound(roundId, baseRevision, data) {
    const round = this.findRound(roundId);
    if (!round) return fail('Dieses Set existiert nicht mehr.');
    if (toInt(baseRevision, 1, Number.MAX_SAFE_INTEGER) !== round.revision) {
      return fail('Dieses Set wurde inzwischen an anderer Stelle geändert. Bitte neu laden, um nichts zu überschreiben.', { code: 'conflict' });
    }
    if (!isPlainObject(data) || !Array.isArray(data.hints) || data.hints.length !== RULES.TIPIT_HINTS_PER_ROUND) {
      return fail('Ungültige Set-Daten.');
    }

    const name = cleanText(data.name, LIMITS.ROUND_NAME);
    const targetTerm = cleanText(data.targetTerm, LIMITS.TARGET_TERM);
    const bonusHintText = cleanText(data.bonusHintText, LIMITS.BONUS_TEXT);
    if (name === null || targetTerm === null || bonusHintText === null) return fail('Ungültige Set-Daten.');

    const hints = [];
    for (let index = 0; index < round.hints.length; index += 1) {
      const incoming = data.hints[index];
      if (!isPlainObject(incoming) || incoming.uid !== round.hints[index].uid) return fail('Ungültige Hinweisdaten.');
      const title = cleanText(incoming.title, LIMITS.HINT_TITLE);
      const text = cleanText(incoming.text, LIMITS.HINT_TEXT);
      const cost = toInt(incoming.cost, 0, LIMITS.HINT_COST_MAX);
      if (title === null || text === null || cost === null) {
        return fail(`Hinweis #${index + 1}: Bitte gültige Werte eingeben (Kosten 0–${LIMITS.HINT_COST_MAX}).`);
      }
      hints.push({ uid: round.hints[index].uid, title: title || `Hinweis ${index + 1}`, text, cost });
    }

    // Bereits gekaufte Hinweise bleiben erhalten (stabile uid). Änderungen daran werden gemeldet.
    const changedPurchased = [];
    if (round.id === this.tipit.activeRoundId) {
      for (const purchase of this.tipit.purchases) {
        const index = round.hints.findIndex((hint) => hint.uid === purchase.hintUid);
        if (index === -1) continue;
        const before = round.hints[index];
        const after = hints[index];
        if (before.title !== after.title || before.text !== after.text) {
          const owner = this.players.get(purchase.playerId);
          changedPurchased.push({ index: index + 1, owner: owner ? owner.name : '?' });
        }
      }
    }

    Object.assign(round, { name, targetTerm, bonusHintText, hints, revision: round.revision + 1 });
    this.changed({ rounds: true, save: false });
    return { ok: true, revision: round.revision, changedPurchased };
  }

  // Übernimmt Sets aus einer Textdatei. Ohne apply wird nur geprüft (Vorschau).
  // Sets werden immer neu angelegt, nie überschrieben.
  importTipitRounds(rawText, { apply = false } = {}) {
    if (typeof rawText !== 'string') return fail('Die Datei konnte nicht gelesen werden.');
    if (Buffer.byteLength(rawText, 'utf8') > LIMITS.IMPORT_BYTES) return fail(`Die Datei ist zu groß (höchstens ${LIMITS.IMPORT_BYTES / 1024} KB).`);
    const { sets, errors } = parseTipitSets(rawText);
    const free = LIMITS.MAX_ROUNDS - this.tipit.rounds.length;
    const preview = { ok: true, sets: sets.map((set) => ({ name: set.name, targetTerm: set.targetTerm })), errors, free };
    if (!apply) return preview;
    if (!sets.length) return fail('Es gibt kein fehlerfreies Set zum Übernehmen.', { errors });
    if (sets.length > free) return fail(`Es ist nur noch Platz für ${free} Sets (höchstens ${LIMITS.MAX_ROUNDS}).`);
    for (const set of sets) {
      const round = createRound(set.name);
      round.targetTerm = set.targetTerm;
      round.bonusHintText = set.bonusHintText;
      round.hints = round.hints.map((hint, index) => ({ ...hint, ...set.hints[index] }));
      this.tipit.rounds.push(round);
    }
    this.changed({ rounds: true, save: false });
    return { ...preview, imported: sets.length };
  }

  deleteTipitRound(roundId) {
    const index = this.tipit.rounds.findIndex((round) => round.id === roundId);
    if (index === -1) return fail('Dieses Set existiert nicht mehr.');
    if (roundId === this.tipit.activeRoundId) return fail('Das aktive Set kann nicht gelöscht werden. Aktiviere zuerst ein anderes Set.');
    if (this.tipit.rounds.length <= 1) return fail('Das letzte Set kann nicht gelöscht werden.');
    this.tipit.rounds.splice(index, 1);
    this.changed({ rounds: true, save: false });
    return { ok: true };
  }

  activateTipitRound(roundId) {
    const round = this.findRound(roundId);
    if (!round) return fail('Dieses Set existiert nicht mehr.');
    if (round.id === this.tipit.activeRoundId) return { ok: true, unchanged: true };
    // Neues Set: alle starten wieder mit den Startmünzen, die TipIt-Punkte bleiben.
    this.tipit.activeRoundId = round.id;
    this.startSetFresh();
    this.changed({ rounds: true });
    return { ok: true };
  }

  // -------------------------------------------------------------- Ansichten
  roundLabel(round) {
    const index = this.tipit.rounds.indexOf(round);
    return round.name || `Set ${index + 1}`;
  }

  /**
   * Erzeugt den Zustand, den ein bestimmter Client sehen darf.
   * viewer = { isMod: boolean, playerId: string|null }
   * Geheime Daten (Begriff, fremde Hinweistexte, ungeöffnete Antworten, Sets)
   * verlassen den Server nur in Richtung Moderator bzw. des jeweiligen Käufers.
   */
  snapshotFor(viewer) {
    const isMod = Boolean(viewer.isMod);
    const round = this.activeRound();
    const answersVisible = isMod || this.tipit.answersRevealed;
    const ownerByHint = new Map(this.tipit.purchases.map((purchase) => [purchase.hintUid, purchase]));

    const players = [...this.players.values()].map((player) => {
      const view = {
        id: player.id,
        name: player.name,
        color: player.color,
        score: player.score,
        coins: player.coins,
        tipitPoints: player.tipitPoints,
        solvedPoints: this.solvedEntry(player.id) ? this.solvedEntry(player.id).points : null,
        online: player.sockets.size > 0,
        hints: this.purchasesOf(player.id).map((purchase) => {
          const index = round.hints.findIndex((hint) => hint.uid === purchase.hintUid);
          return { uid: purchase.hintUid, index: index + 1, title: index >= 0 ? round.hints[index].title : '' };
        })
      };
      if (answersVisible || player.id === viewer.playerId) view.answer = player.answer;
      return view;
    });

    const winner = this.buzzer.winnerId ? this.players.get(this.buzzer.winnerId) : null;
    const tipit = {
      roundLabel: this.roundLabel(round),
      roundName: round.name,
      roundNumber: this.tipit.rounds.indexOf(round) + 1,
      hints: round.hints.map((hint, index) => {
        const purchase = ownerByHint.get(hint.uid);
        const owner = purchase ? this.players.get(purchase.playerId) : null;
        const view = {
          uid: hint.uid,
          index: index + 1,
          title: hint.title,
          cost: hint.cost,
          ownerId: owner ? owner.id : null,
          ownerName: owner ? owner.name : null
        };
        if (isMod) view.text = hint.text;
        return view;
      }),
      bonusRevealed: this.tipit.bonusRevealed,
      bonusText: this.tipit.bonusRevealed || isMod ? round.bonusHintText : null,
      answersRevealed: this.tipit.answersRevealed
    };
    if (isMod) {
      tipit.targetTerm = round.targetTerm;
      tipit.activeRoundId = round.id;
    }

    const snapshot = {
      rules: {
        maxPlayers: RULES.MAX_PLAYERS,
        maxHints: RULES.TIPIT_MAX_HINTS_PER_PLAYER,
        startCoins: RULES.TIPIT_START_COINS
      },
      players,
      buzzer: {
        locked: this.buzzer.locked,
        winnerId: winner ? winner.id : null,
        winnerName: winner ? winner.name : null
      },
      question: this.question,
      imageId: this.image ? this.image.id : null,
      tipit,
      me: null
    };

    const me = viewer.playerId ? this.players.get(viewer.playerId) : null;
    if (me) {
      snapshot.me = {
        id: me.id,
        name: me.name,
        hints: this.purchasesOf(me.id).map((purchase) => {
          const index = round.hints.findIndex((hint) => hint.uid === purchase.hintUid);
          const hint = round.hints[index];
          return hint ? { uid: hint.uid, index: index + 1, title: hint.title, text: hint.text } : null;
        }).filter(Boolean)
      };
    }
    return snapshot;
  }

  roundsForModerator() {
    return {
      revision: this.roundsRevision,
      activeRoundId: this.tipit.activeRoundId,
      rounds: this.tipit.rounds.map((round, index) => ({
        ...round,
        // Die Moderation kennt die Begriffe – ohne Namen steht der Begriff in der Liste.
        label: round.name || round.targetTerm || `Set ${index + 1}`,
        hints: round.hints.map((hint) => ({ ...hint }))
      }))
    };
  }
}

module.exports = { Game, PLAYER_COLORS, normalizeStoredRound };
