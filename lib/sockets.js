'use strict';

const { LIMITS } = require('./config');
const { isPlainObject, isId, toBuffer, detectImageType } = require('./validate');
const { AudioRelay } = require('./audio-relay');

const UNAUTHORIZED = { ok: false, error: 'Keine Moderator-Berechtigung. Bitte erneut anmelden.', code: 'unauthorized' };
const MODERATOR_CANNOT_PLAY = {
  ok: false,
  code: 'moderator',
  error: 'Du bist in diesem Browser als Moderator angemeldet. Zum Mitspielen bitte einen anderen Browser oder ein privates Fenster nutzen.'
};
const TOO_MANY = { ok: false, error: 'Zu viele Anfragen – bitte kurz warten.', code: 'rate-limit' };

function attachSockets(io, { game, auth, logger = console }) {
  const relay = new AudioRelay();
  const waitingForAudio = new Set(); // Sockets, die auf den nächsten Einstiegspunkt warten

  const isMod = (socket) => auth.isValidToken(socket.data.modToken);
  const viewerFor = (socket) => ({ isMod: isMod(socket), playerId: game.socketToPlayer.get(socket.id) || null });

  // ---------------------------------------------------------- Broadcasting
  // Mehrere Änderungen innerhalb eines Event-Loop-Durchlaufs werden zu einem
  // einzigen Zustands-Update pro Client zusammengefasst.
  let flushScheduled = false;
  let roundsDirty = false;

  function sendState(socket) {
    socket.emit('state', game.snapshotFor(viewerFor(socket)));
  }

  function sendRounds(target) {
    target.emit('tipit:rounds', game.roundsForModerator());
  }

  function flush() {
    flushScheduled = false;
    for (const socket of io.of('/').sockets.values()) sendState(socket);
    if (roundsDirty) {
      roundsDirty = false;
      for (const socket of io.of('/').sockets.values()) if (isMod(socket)) sendRounds(socket);
    }
  }

  game.on('change', ({ rounds }) => {
    if (rounds) roundsDirty = true;
    if (!flushScheduled) {
      flushScheduled = true;
      setImmediate(flush);
    }
  });

  // Live-Antworten: nur an Moderatoren – nach dem Aufdecken an alle.
  game.on('answer', ({ playerId, answer }) => {
    const payload = { playerId, answer };
    for (const socket of io.of('/').sockets.values()) {
      if (game.socketToPlayer.get(socket.id) === playerId) continue;
      if (isMod(socket) || game.tipit.answersRevealed) socket.emit('answer', payload);
    }
  });

  game.on('answers-cleared', () => io.emit('answers:cleared'));

  game.on('fx', ({ type, playerId }) => {
    const player = playerId ? game.players.get(playerId) : null;
    io.emit('fx', { type, playerId, playerName: player ? player.name : null });
  });

  // Abgemeldete Moderatoren verlieren sofort ihre offenen Verbindungen.
  auth.onSessionDestroyed((tokenKey) => {
    for (const socket of io.of('/').sockets.values()) {
      if (socket.data.modToken && auth.tokenKey(socket.data.modToken) === tokenKey) socket.disconnect(true);
    }
  });

  const pruneTimer = setInterval(() => {
    const removed = game.pruneOfflinePlayers();
    if (removed.length) logger.log(`Offline-Spieler entfernt: ${removed.join(', ')}`);
  }, 60 * 1000);
  pruneTimer.unref();

  function notifyRemoved(result) {
    for (const socketId of result.socketIds || []) {
      const target = io.of('/').sockets.get(socketId);
      if (target) target.emit('player:removed', { message: 'Der Moderator hat dich aus dem Spiel entfernt.' });
    }
  }

  function stopAudio() {
    if (relay.stop()) io.to('audio').emit('audio:stop');
    waitingForAudio.clear();
  }

  // ------------------------------------------------------------ Verbindung
  io.use((socket, next) => {
    const token = auth.tokenFromCookieHeader(socket.handshake.headers.cookie);
    socket.data.modToken = auth.isValidToken(token) ? token : null;
    next();
  });

  io.on('connection', (socket) => {
    let bucket = LIMITS.EVENTS_PER_SECOND;
    let bucketTime = Date.now();
    const allowEvent = () => {
      const now = Date.now();
      bucket = Math.min(LIMITS.EVENTS_PER_SECOND, bucket + ((now - bucketTime) / 1000) * LIMITS.EVENTS_PER_SECOND);
      bucketTime = now;
      if (bucket < 1) return false;
      bucket -= 1;
      return true;
    };

    // Einheitliche Registrierung aller Ereignisse: Rate-Limit, Rechteprüfung,
    // Fehlerbehandlung und Antwort per Acknowledgement.
    function on(event, { mod = false } = {}, handler) {
      socket.on(event, (...args) => {
        const ack = typeof args[args.length - 1] === 'function' ? args.pop() : null;
        const reply = (result) => { if (ack) ack(result || { ok: true }); };
        if (!allowEvent()) return reply(TOO_MANY);
        if (mod && !isMod(socket)) return reply(UNAUTHORIZED);
        try {
          return reply(handler(...args));
        } catch (error) {
          logger.error(`Fehler bei "${event}":`, error);
          return reply({ ok: false, error: 'Interner Serverfehler.' });
        }
      });
    }

    socket.emit('session', { isModerator: isMod(socket) });
    sendState(socket);
    if (isMod(socket)) sendRounds(socket);

    // --------------------------------------------------------- Spieler
    on('player:join', {}, (payload) => {
      if (isMod(socket)) return MODERATOR_CANNOT_PLAY;
      return game.join(isPlainObject(payload) ? payload.name : null, socket.id);
    });

    on('player:resume', {}, (payload) => {
      if (isMod(socket)) return MODERATOR_CANNOT_PLAY;
      return game.resume(isPlainObject(payload) ? payload.token : null, socket.id);
    });

    on('player:leave', {}, () => game.leave(socket.id));

    on('buzzer:press', {}, () => game.pressBuzzer(socket.id));

    on('answer:set', {}, (text) => game.setAnswer(socket.id, text));

    // ------------------------------------------------------- Moderator
    on('buzzer:correct', { mod: true }, (points) => game.judgeCorrect(points));
    on('buzzer:wrong', { mod: true }, () => game.judgeWrong());
    on('buzzer:release', { mod: true }, () => game.releaseBuzzer());
    on('scores:reset', { mod: true }, () => game.resetScores());
    on('answers:clear', { mod: true }, () => game.clearAnswers());
    on('question:set', { mod: true }, (text) => game.setQuestion(text));

    on('player:remove', { mod: true }, (playerId) => {
      if (!isId(playerId)) return { ok: false, error: 'Spieler nicht gefunden.' };
      const result = game.removePlayer(playerId);
      if (result.ok) notifyRemoved(result);
      return result.ok ? { ok: true, message: `${result.name} wurde entfernt.` } : result;
    });

    on('player:adjust', { mod: true }, (payload) => {
      if (!isPlainObject(payload) || !isId(payload.playerId)) return { ok: false, error: 'Ungültige Anfrage.' };
      return game.adjustPlayer(payload.playerId, payload.field, payload.delta);
    });

    on('image:set', { mod: true }, (data) => {
      const buffer = toBuffer(data);
      if (!buffer || buffer.length === 0) return { ok: false, error: 'Keine Bilddaten erhalten.' };
      if (buffer.length > LIMITS.IMAGE_BYTES) return { ok: false, error: 'Das Bild ist zu groß (max. 2 MB).' };
      const mime = detectImageType(buffer);
      if (!mime) return { ok: false, error: 'Nicht unterstütztes Bildformat. Erlaubt sind PNG, JPEG, GIF und WebP.' };
      return game.setImage(buffer, mime);
    });

    on('image:clear', { mod: true }, () => game.clearImage());

    // ---------------------------------------------------------- TipIt
    const playerAndHint = (payload) => isPlainObject(payload) && isId(payload.playerId) && isId(payload.hintUid);

    on('tipit:assign', { mod: true }, (payload) => {
      if (!playerAndHint(payload)) return { ok: false, error: 'Ungültige Zuweisung.' };
      return game.assignHint(payload.playerId, payload.hintUid);
    });

    on('tipit:unassign', { mod: true }, (hintUid) => {
      if (!isId(hintUid)) return { ok: false, error: 'Ungültiger Hinweis.' };
      return game.unassignHint(hintUid);
    });

    on('tipit:correct', { mod: true }, (playerId) => {
      if (!isId(playerId)) return { ok: false, error: 'Spieler nicht gefunden.' };
      return game.tipitCorrect(playerId);
    });

    on('tipit:uncorrect', { mod: true }, (playerId) => {
      if (!isId(playerId)) return { ok: false, error: 'Spieler nicht gefunden.' };
      return game.tipitUndoCorrect(playerId);
    });

    on('tipit:reset-points', { mod: true }, () => game.resetTipitPoints());

    on('tipit:import', { mod: true }, (payload) => {
      if (!isPlainObject(payload) || typeof payload.text !== 'string') return { ok: false, error: 'Die Datei konnte nicht gelesen werden.' };
      return game.importTipitRounds(payload.text, { apply: payload.apply === true });
    });

    on('tipit:bonus', { mod: true }, (revealed) => game.setBonusRevealed(revealed));
    on('tipit:answers', { mod: true }, (revealed) => game.setAnswersRevealed(revealed));
    on('tipit:reset-round', { mod: true }, () => game.resetTipitRound());
    on('tipit:reset-coins', { mod: true }, () => game.resetCoins());
    on('tipit:round-create', { mod: true }, () => game.createTipitRound());

    on('tipit:round-save', { mod: true }, (payload) => {
      if (!isPlainObject(payload) || !isId(payload.roundId)) return { ok: false, error: 'Ungültige Anfrage.' };
      return game.saveTipitRound(payload.roundId, payload.revision, payload.data);
    });

    on('tipit:round-delete', { mod: true }, (roundId) => {
      if (!isId(roundId)) return { ok: false, error: 'Ungültiges Set.' };
      return game.deleteTipitRound(roundId);
    });

    on('tipit:round-activate', { mod: true }, (roundId) => {
      if (!isId(roundId)) return { ok: false, error: 'Ungültiges Set.' };
      return game.activateTipitRound(roundId);
    });

    // ------------------------------------------------------ Live-Audio
    on('audio:subscribe', {}, () => {
      socket.join('audio');
      if (!relay.live) return { ok: true, live: false };
      socket.emit('audio:start', { streamId: relay.streamId });
      const catchup = relay.catchup();
      if (catchup) socket.emit('audio:chunk', { streamId: relay.streamId, data: catchup });
      else waitingForAudio.add(socket.id);
      return { ok: true, live: true };
    });

    on('audio:start', { mod: true }, () => {
      waitingForAudio.clear();
      const streamId = relay.start(socket.id);
      io.to('audio').emit('audio:start', { streamId });
      // Alle Abonnenten brauchen das Initialisierungssegment dieses neuen Streams.
      for (const id of io.of('/').adapter.rooms.get('audio') || []) waitingForAudio.add(id);
      return { ok: true, streamId };
    });

    on('audio:chunk', { mod: true }, (payload) => {
      if (!isPlainObject(payload) || payload.streamId !== relay.streamId || relay.ownerSocketId !== socket.id) {
        return { ok: false, error: 'Kein aktiver Stream.' };
      }
      const buffer = toBuffer(payload.data);
      if (!buffer || buffer.length === 0 || buffer.length > LIMITS.AUDIO_CHUNK_BYTES) return { ok: false, error: 'Ungültige Audiodaten.' };

      relay.push(buffer);
      const catchup = waitingForAudio.size ? relay.catchup() : null;
      const skip = [...waitingForAudio];
      if (catchup) {
        for (const id of waitingForAudio) io.to(id).emit('audio:chunk', { streamId: relay.streamId, data: catchup });
        waitingForAudio.clear();
      }
      io.to('audio').except(skip).emit('audio:chunk', { streamId: relay.streamId, data: buffer });
      return { ok: true };
    });

    on('audio:stop', { mod: true }, () => {
      // Nur der Moderator-Tab, der den Stream gestartet hat, kann ihn beenden.
      if (relay.ownerSocketId === socket.id) stopAudio();
      return { ok: true };
    });

    socket.on('disconnect', () => {
      waitingForAudio.delete(socket.id);
      if (relay.ownerSocketId === socket.id) stopAudio();
      game.disconnectSocket(socket.id);
    });
  });

  return {
    relay,
    close: () => clearInterval(pruneTimer)
  };
}

module.exports = { attachSockets };
