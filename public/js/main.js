// Spielerseite: Buzzer-Modus
import {
  $, h, setText, setNumber, connect, request, trackConnection, throttle, toast, setupVolume,
  play, flash, warmUpEffects, createPlayerSession, storage
} from './common.js';
import { LiveAudioPlayer } from './audio-player.js';
import { playerMark } from './player-marks.js';
import { createOrbits } from './orbits.js';
import { createStars } from './stars.js';
import { glitchIn, glitchOut } from './glitch.js';
import { InstantSound } from './instant-sound.js';
import { diveIntoRingPlanet, warmUpDive, ARRIVE_KEY } from './dive.js';

const els = {
  joinView: $('#joinView'),
  gameView: $('#gameView'),
  joinForm: $('#joinForm'),
  joinBtn: $('#joinBtn'),
  joinError: $('#joinError'),
  nameInput: $('#playerNameInput'),
  leaveBtn: $('#leaveBtn'),
  question: $('#questionDisplay'),
  buzzer: $('#buzzerBtn'),
  buzzerLabel: $('#buzzerLabel'),
  status: $('#buzzerStatus'),
  answer: $('#answerInput'),
  board: $('#board'),
  imageLayer: $('#questionImageLayer'),
  conn: $('#connStatus'),
  audioUnlock: $('#audioUnlockBtn'),
  audioNotice: $('#audioNotice'),
  sounds: { buzzer: $('#buzzerSound'), correct: $('#correctSound'), wrong: $('#wrongSound') },
  liveAudio: $('#liveAudio')
};

const socket = connect();
let state = null;
let connected = false;
let lastPress = 0;
let syncAnswerFromServer = false; // nach Beitritt/Neuladen die gespeicherte Antwort übernehmen
const rows = new Map(); // playerId -> { root, mark, color, name, tag, score }
const stars = createStars();
const orbits = createOrbits();
orbits.bindSpeed($('#planetSpeed'));

// Die Planeten kreisen im Spiel um den Buzzer, beim Beitreten um die Namenskarte.
function showView(view) {
  if (transition && transition.view === view) return; // der Übergang läuft bereits dorthin
  finishTransition();
  const other = view === 'game' ? els.joinView : els.gameView;
  if (!other.hidden && !reducedMotion.matches) {
    startTransition(view);
    return;
  }
  els.joinView.hidden = view !== 'join';
  els.gameView.hidden = view !== 'game';
  orbits.anchor(view === 'game' ? els.buzzer : els.joinView);
  if (view === 'game') warmUpEffects($('.buzzer-sun', els.buzzer));
  warmUpDive();
}

// Wechsel zwischen Namenskarte und Spielfeld (Zeiten in Millisekunden): Die alte
// Ansicht zerfällt per Glitch, das Planetensystem fährt hinüber, dann baut sich
// die neue per Glitch auf.
const CHANGE = { out: 380, glideDelay: 230, glide: 1350, inDelay: 1400 };
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let transition = null; // { view, from, to, animations, glitches, timers }

// Glitch-Teile je Ansicht. Beim Spielfeld einzeln statt über #gameView: die Planeten
// laufen zwischen Buzzer und Fragefenster hindurch. after: Versatz beim Auftritt.
const PRINT = ['var(--red)', 'var(--blue)'];
const PARTS = {
  game: [
    { el: $('#questionPanel'), after: 0, duration: 500, strips: 18, shift: 34, plates: PRINT },
    { el: els.buzzer, after: 80, duration: 500, strips: 15, shift: 46, plates: ['var(--blue)', 'var(--yellow)'] },
    { el: $('.key-hint'), after: 260, duration: 300, strips: 4, shift: 16, plates: PRINT }
  ],
  join: [{ el: els.joinView, after: 0, duration: 500, strips: 14, shift: 34, plates: PRINT }]
};
const lastIn = (view) => Math.max(...PARTS[view].map(({ after, duration }) => after + duration));

function startTransition(view) {
  const toGame = view === 'game';
  const [from, to] = toGame ? [els.joinView, els.gameView] : [els.gameView, els.joinView];
  window.scrollTo(0, 0);
  // Die alte Ansicht bleibt an ihrem Platz, darunter steht schon die neue.
  // absolute statt fixed: fixed würde die Ebenen von Buzzer und Planeten vertauschen.
  const { left, top, width, height } = from.getBoundingClientRect();
  Object.assign(from.style, { position: 'absolute', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, margin: '0' });
  from.inert = true;
  to.hidden = false;
  to.inert = true;
  orbits.anchor(toGame ? els.buzzer : els.joinView, { delay: CHANGE.glideDelay, duration: CHANGE.glide, easing: 'cubic-bezier(0.65, 0, 0.35, 1)' });

  const outs = PARTS[toGame ? 'join' : 'game'].map(({ el, after, ...look }) => glitchOut(el, { ...look, duration: CHANGE.out }));
  const ins = PARTS[view].map(({ el, after, ...look }) => glitchIn(el, { delay: CHANGE.inDelay + after, ...look }));
  // „Verlassen“ ist nur ein Link in der Kopfzeile: weich statt Glitch
  const animations = toGame ? [els.leaveBtn.animate([{ opacity: 0 }, {}], { delay: CHANGE.inDelay, duration: 500, easing: 'ease-out', fill: 'backwards' })] : [];
  const timers = [
    // Bedienbar, sobald die neue Ansicht erscheint – nicht erst am Ende
    setTimeout(() => {
      to.inert = false;
      for (const glitch of ins) glitch.start();
    }, CHANGE.inDelay),
    setTimeout(() => {
      finishTransition();
      if (toGame) warmUpEffects($('.buzzer-sun', els.buzzer));
    }, CHANGE.inDelay + lastIn(view) + 50)
  ];
  transition = { view, from, to, animations, glitches: [...outs, ...ins], timers };
}

/** Beendet den Übergang und räumt die alte Ansicht weg. */
function finishTransition() {
  if (!transition) return;
  const { from, to, animations, glitches, timers } = transition;
  transition = null;
  timers.forEach(clearTimeout);
  from.hidden = true;
  for (const animation of animations) animation.cancel();
  for (const glitch of glitches) glitch.cancel();
  from.removeAttribute('style');
  from.inert = false;
  to.inert = false;
}
setupVolume({
  gameSlider: $('#gameVolume'),
  liveSlider: $('#liveVolume'),
  buzzer: els.sounds.buzzer,
  correct: els.sounds.correct,
  wrong: els.sounds.wrong,
  liveAudio: els.liveAudio
});

// ------------------------------------------------------------ Sitzung
const session = createPlayerSession(socket, {
  onJoined(result) {
    els.leaveBtn.hidden = false;
    els.joinError.textContent = '';
    if (result.rejoined) toast(`Willkommen zurück, ${result.name}!`, 'success');
    syncAnswerFromServer = true;
    render();
    showView('game'); // zuletzt: die Planeten brauchen den fertigen Aufbau als Ziel
  },
  onSignedOut(message) {
    els.leaveBtn.hidden = true;
    els.joinError.textContent = message || '';
    if (!els.nameInput.value) els.nameInput.value = session.savedName();
    showView('join');
  }
});
if (!storage.get('bzzr.playerToken')) {
  showView('join');
  els.nameInput.value = session.savedName();
}

// Der Sound beginnt mit einem Klick und muss deshalb genau beim Drücken kommen. Auf
// die Antwort des Servers zu warten wäre hörbar zu spät – also vorher selbst prüfen.
const transitionSound = new InstantSound('/sounds/transition_beeps.mp3');
// Verlassen klappt immer (notfalls nur auf diesem Gerät) – der Rückweg-Sound braucht keine Prüfung.
const backSound = new InstantSound('/sounds/back_transition_beeps.mp3');
for (const type of ['pointerdown', 'keydown']) {
  els.joinView.addEventListener(type, () => transitionSound.prepare(), { passive: true });
  els.leaveBtn.addEventListener(type, () => backSound.prepare(), { passive: true });
}

/** Wird der Server diesen Namen annehmen? Gleiche Regeln wie join() in lib/game.js. */
function canJoin(name) {
  if (!connected || !state || 'targetTerm' in state.tipit) return false; // targetTerm sieht nur die Moderation
  const key = name.toLocaleLowerCase('de-DE');
  const existing = state.players.find((player) => player.name.toLocaleLowerCase('de-DE') === key);
  return existing ? !existing.online : state.players.length < state.rules.maxPlayers;
}

els.joinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = els.nameInput.value.trim();
  if (!name) {
    els.joinError.textContent = 'Bitte gib einen Namen ein.';
    els.nameInput.focus();
    return;
  }
  const expected = canJoin(name);
  const volume = Number($('#gameVolume').value);
  if (expected) transitionSound.play(volume);
  els.joinBtn.disabled = true;
  const result = await session.join(name);
  els.joinBtn.disabled = false;
  if (result.ok) {
    if (!expected) transitionSound.play(volume);
  } else {
    transitionSound.stop(); // z. B. Name im selben Moment vergeben
    els.joinError.textContent = result.error;
  }
  audio.unlock();
});

els.leaveBtn.addEventListener('click', async () => {
  backSound.play(Number($('#gameVolume').value));
  await session.leave();
  toast('Du hast das Spiel verlassen. Deine Punkte sind damit freigegeben.', 'info');
});

// Zu TipIt: Flug in den Ringplaneten, dort baut sich die TipIt-Seite per Glitch auf
let diving = false;
$('#tipitLink').addEventListener('click', (event) => {
  if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  diveToTipit();
});

// Auch ein Klick auf den kleinen Ringplaneten selbst führt zu TipIt – aber nicht, solange er
// am Buzzer vorbeizieht: Wer buzzern will, soll nicht aus Versehen die Seite verlassen.
document.documentElement.classList.add('ring-link');
const BUZZER_GUARD = 36; // px Abstand um den Buzzer, in dem der Ring nicht reagiert
document.addEventListener('click', (event) => {
  const ring = event.target instanceof Element && event.target.closest('.p-ring');
  if (!ring || event.button !== 0) return;
  if (!els.gameView.hidden && els.buzzer.getClientRects().length) {
    const b = els.buzzer.getBoundingClientRect();
    const r = ring.getBoundingClientRect();
    const gap = Math.hypot(r.left + r.width / 2 - (b.left + b.width / 2), r.top + r.height / 2 - (b.top + b.height / 2)) - b.width / 2 - r.width / 2;
    if (gap < BUZZER_GUARD) {
      // Liegt der Ring gerade vor dem Buzzer, war der Klick fürs Buzzern gedacht
      if (Math.hypot(event.clientX - (b.left + b.width / 2), event.clientY - (b.top + b.height / 2)) <= b.width / 2) els.buzzer.click();
      return;
    }
  }
  diveToTipit();
});

function diveToTipit() {
  if (diving) return;
  const url = $('#tipitLink').href;
  finishTransition();
  const go = () => {
    try { sessionStorage.setItem(ARRIVE_KEY, String(Date.now())); } catch { /* dann ohne Glitch */ }
    window.location.href = url;
  };
  // Der Buzzer ist die Mitte des Sonnensystems. Alles andere ist Bedienoberfläche direkt vor
  // der Kamera (near), die Kopfzeile noch etwas näher als der Rest
  const parts = [
    { el: $('.topbar'), near: 0.6 },
    ...(els.gameView.hidden
      ? [{ el: els.joinView, near: 1 }]
      // Buzzer und Hinweis einzeln: Bewegte man den Bereich drumherum, würde er zu einer
      // eigenen Ebene und der Buzzer rutschte unter die hinteren Planeten
      : [{ el: $('#questionPanel'), near: 1 }, { el: els.buzzer }, { el: $('.key-hint'), near: 1 }])
  ];
  // Der riesig vorbeifliegende Buzzer darf das Planetensystem nicht mitziehen
  orbits.hold(true);
  diving = !reducedMotion.matches && diveIntoRingPlanet({ parts, stars, done: go });
  if (!diving) go();
}
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  diving = false;
  orbits.hold(false);
});

// ------------------------------------------------------------- Buzzer
function pressBuzzer() {
  if (!session.playerId || !connected || !state || state.buzzer.locked) return;
  const now = Date.now();
  if (now - lastPress < 300) return;
  lastPress = now;
  request(socket, 'buzzer:press').then((result) => {
    if (!result.ok && result.code !== 'locked') toast(result.error, 'error');
  });
}

els.buzzer.addEventListener('click', () => {
  audio.unlock();
  pressBuzzer();
});

window.addEventListener('keydown', (event) => {
  audio.unlock();
  if (event.code !== 'Space' && event.key !== ' ') return;
  const target = event.target;
  const isTyping = target instanceof HTMLTextAreaElement || target.isContentEditable
    || (target instanceof HTMLInputElement && !['range', 'checkbox', 'radio', 'button'].includes(target.type));
  if (isTyping || els.gameView.hidden || els.gameView.inert) return;
  event.preventDefault();
  if (!event.repeat) pressBuzzer();
});

// ------------------------------------------------------------ Antwort
const sendAnswer = throttle((text) => socket.emit('answer:set', text), 120);
els.answer.addEventListener('input', () => sendAnswer(els.answer.value));
socket.on('answers:cleared', () => {
  els.answer.value = '';
  toast('Der Moderator hat alle Antworten geleert.', 'info');
});

// ----------------------------------------------------------- Rendering
function renderRow(player) {
  let row = rows.get(player.id);
  if (!row) {
    const name = h('span');
    const tag = h('span', { class: 'tag' });
    const score = h('span', { class: 'score' });
    const root = h('li', {}, h('span'), h('span', { class: 'name' }, name, tag), score);
    row = { root, name, tag, score, color: null };
    rows.set(player.id, row);
  }
  if (row.color !== player.color) {
    row.root.firstChild.replaceWith(playerMark(player.color));
    row.color = player.color;
  }
  const isMe = player.id === session.playerId;
  setText(row.name, player.name);
  setText(row.tag, player.online ? (isMe ? 'du' : '') : 'offline');
  setNumber(row.score, player.score);
  row.root.classList.toggle('is-offline', !player.online);
  row.root.classList.toggle('is-winner', state.buzzer.locked && state.buzzer.winnerId === player.id);
  row.root.title = player.online ? player.name : `${player.name} (offline)`;
  return row.root;
}

function renderPlayers() {
  const ids = new Set(state.players.map((player) => player.id));
  for (const [id, row] of rows) {
    if (!ids.has(id)) {
      row.root.remove();
      rows.delete(id);
    }
  }
  state.players.forEach((player, index) => {
    const root = renderRow(player);
    if (els.board.children[index] !== root) els.board.insertBefore(root, els.board.children[index] || null);
  });
}

function renderBuzzer() {
  const { locked, winnerId, winnerName } = state.buzzer;
  const isMe = locked && winnerId === session.playerId;
  let buzzerState = 'free';
  if (!connected) buzzerState = 'offline';
  else if (locked) buzzerState = isMe ? 'winner' : 'locked';

  els.buzzer.dataset.state = buzzerState;
  els.buzzer.disabled = buzzerState !== 'free';
  document.body.classList.toggle('is-locked', buzzerState === 'locked');
  const label = locked ? winnerName || '' : 'bzzr';
  setText(els.buzzerLabel, label);
  els.buzzerLabel.classList.toggle('is-long', label.length > 7);

  let status;
  if (!connected) status = 'Verbindung getrennt – verbinde neu …';
  else if (isMe) status = 'Du warst am schnellsten!';
  else if (locked) status = `${winnerName || 'Jemand'} war am schnellsten!`;
  else status = 'Buzzer ist frei!';
  if (els.status.textContent !== status) {
    if (locked && !isMe && connected) {
      els.status.replaceChildren(h('span', { class: 'mark', text: winnerName || 'Jemand' }), ' war am schnellsten!');
    } else {
      els.status.textContent = status;
    }
  }
  els.status.dataset.tone = connected ? '' : 'offline';
  els.buzzer.setAttribute('aria-label', `Buzzer – ${status}`);
}

const IMAGE_FADE = 450; // etwas länger als --image-fade in siebdruck.css
let currentImageId = null;

function renderImage() {
  if (state.imageId === currentImageId) return;
  currentImageId = state.imageId;
  if (currentImageId) showImage(currentImageId);
  else hideImage();
}

/** Lädt das Bild erst vollständig und blendet dann über (von der Frage oder vom alten Bild). */
async function showImage(id) {
  const next = els.imageLayer.cloneNode(true);
  const images = [...next.querySelectorAll('img')];
  for (const img of images) img.src = `/question-image/${encodeURIComponent(id)}`;
  try {
    await Promise.all(images.map((img) => img.decode()));
  } catch {
    if (currentImageId !== id) return;
    currentImageId = null; // nächster Spielstand versucht es erneut
    hideImage();
    return;
  }
  if (currentImageId !== id) return; // inzwischen ersetzt oder entfernt

  const previous = els.imageLayer;
  previous.before(next);
  els.imageLayer = next;
  if (document.body.classList.contains('has-image')) {
    // Das alte Bild liegt noch über dem neuen und blendet aus
    for (const el of [previous, ...previous.querySelectorAll('[id]')]) el.removeAttribute('id');
    previous.classList.add('is-leaving');
    setTimeout(() => previous.remove(), IMAGE_FADE);
  } else {
    previous.remove();
    void getComputedStyle(next).opacity; // Startwert festhalten, sonst gibt es keine Überblendung
    document.body.classList.add('has-image');
  }
}

function hideImage() {
  document.body.classList.remove('has-image');
  const layer = els.imageLayer;
  setTimeout(() => {
    if (document.body.classList.contains('has-image')) return;
    for (const img of layer.querySelectorAll('img')) img.removeAttribute('src');
  }, IMAGE_FADE);
}

function render() {
  if (!state) return;
  setText(els.question, state.question);
  renderPlayers();
  renderBuzzer();
  renderImage();
}

socket.on('state', (next) => {
  state = next;
  if (syncAnswerFromServer && state.me) {
    syncAnswerFromServer = false;
    const me = state.players.find((player) => player.id === state.me.id);
    if (me && document.activeElement !== els.answer) els.answer.value = me.answer || '';
  }
  render();
});

socket.on('fx', ({ type, playerId }) => {
  if (type === 'buzz') {
    play(els.sounds.buzzer);
    if (playerId === session.playerId) flash('buzz');
  } else if (type === 'correct') {
    play(els.sounds.correct);
    flash('correct');
  } else if (type === 'wrong') {
    play(els.sounds.wrong);
    flash('wrong');
  }
});

trackConnection(socket, els.conn, (connectionState) => {
  connected = connectionState === 'online';
  if (state) renderBuzzer();
});

// ------------------------------------------------------------ Live-Audio
const AUDIO_TEXT = {
  idle: '',
  live: 'Live-Audio läuft',
  blocked: '',
  unsupported: 'Live-Audio wird von diesem Browser nicht unterstützt – das Spiel funktioniert trotzdem.',
  error: 'Live-Audio wird neu verbunden …'
};

const audio = new LiveAudioPlayer(els.liveAudio, (status) => {
  els.audioUnlock.hidden = status !== 'blocked';
  setText(els.audioNotice, AUDIO_TEXT[status] || '');
  if (status === 'error') setTimeout(() => request(socket, 'audio:subscribe'), 1000);
});
els.audioUnlock.addEventListener('click', () => audio.unlock());
document.addEventListener('pointerdown', () => audio.unlock(), { passive: true });

socket.on('connect', () => request(socket, 'audio:subscribe'));
socket.on('audio:start', ({ streamId }) => audio.start(streamId));
socket.on('audio:chunk', ({ streamId, data }) => audio.push(streamId, data));
socket.on('audio:stop', () => audio.stop());
