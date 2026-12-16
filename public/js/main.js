// Spielerseite: Buzzer-Modus
import {
  $, h, setText, setNumber, connect, request, trackConnection, throttle, toast, setupVolume,
  play, flash, warmUpEffects, createPlayerSession, storage
} from './common.js';
import { LiveAudioPlayer } from './audio-player.js';
import { playerMark } from './player-marks.js';
import { createOrbits } from './orbits.js';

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
  image: $('#questionImage'),
  imageGrey: $('#questionImageGrey'),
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
const orbits = createOrbits();
orbits.bindSpeed($('#planetSpeed'));

// Die Planeten kreisen im Spiel um den Buzzer, beim Beitreten um die Namenskarte.
function showView(view) {
  els.joinView.hidden = view !== 'join';
  els.gameView.hidden = view !== 'game';
  orbits.anchor(view === 'game' ? els.buzzer : els.joinView);
  if (view === 'game') warmUpEffects($('.buzzer-sun', els.buzzer));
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
    showView('game');
    els.leaveBtn.hidden = false;
    els.joinError.textContent = '';
    if (result.rejoined) toast(`Willkommen zurück, ${result.name}!`, 'success');
    syncAnswerFromServer = true;
    render();
  },
  onSignedOut(message) {
    showView('join');
    els.leaveBtn.hidden = true;
    els.joinError.textContent = message || '';
    if (!els.nameInput.value) els.nameInput.value = session.savedName();
  }
});
if (!storage.get('bzzr.playerToken')) {
  showView('join');
  els.nameInput.value = session.savedName();
}

els.joinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const name = els.nameInput.value.trim();
  if (!name) {
    els.joinError.textContent = 'Bitte gib einen Namen ein.';
    els.nameInput.focus();
    return;
  }
  els.joinBtn.disabled = true;
  const result = await session.join(name);
  els.joinBtn.disabled = false;
  if (!result.ok) els.joinError.textContent = result.error;
  audio.unlock();
});

els.leaveBtn.addEventListener('click', async () => {
  await session.leave();
  toast('Du hast das Spiel verlassen. Deine Punkte sind damit freigegeben.', 'info');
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
  if (isTyping || els.gameView.hidden) return;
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
  const label = locked ? winnerName || '' : 'buzz';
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

let currentImageId = null;
function renderImage() {
  if (state.imageId === currentImageId) return;
  currentImageId = state.imageId;
  const url = currentImageId ? `/question-image/${encodeURIComponent(currentImageId)}` : '';
  for (const img of [els.image, els.imageGrey]) {
    if (url) img.src = url;
    else img.removeAttribute('src');
  }
  document.body.classList.toggle('has-image', Boolean(url));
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
