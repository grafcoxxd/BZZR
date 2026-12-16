// Mod Office: Steuerung des Buzzer-Modus
import { $, h, setText, setNumber, animate, connect, request, trackConnection, toast, report, confirmDialog, storage, play } from './common.js';
import { playerMark } from './player-marks.js';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

const els = {
  conn: $('#connStatus'),
  logout: $('#logoutBtn'),
  questionForm: $('#questionForm'),
  questionInput: $('#questionInput'),
  questionLive: $('#questionLive'),
  clearQuestion: $('#clearQuestionBtn'),
  winnerAnswer: $('#winnerAnswer'),
  replaceImage: $('#replaceImageBtn'),
  waiting: $('#waitingText'),
  winnerName: $('#winnerName'),
  winnerHint: $('#winnerHint'),
  judge: $('#judgeControls'),
  correct: $('#correctBtn'),
  correctPoints: $('#correctPoints'),
  wrong: $('#wrongBtn'),
  release: $('#releaseBtn'),
  points: $('#pointsButtons'),
  audioBtn: $('#audioBtn'),
  audioIcon: $('#audioIcon'),
  audioLabel: $('#audioLabel'),
  clearAnswers: $('#clearAnswersBtn'),
  resetScores: $('#resetScoresBtn'),
  players: $('#playersContainer'),
  playerCount: $('#playerCount'),
  noPlayers: $('#noPlayers'),
  imageUpload: $('#imageUpload'),
  dropZone: $('#dropZone'),
  previewContainer: $('#previewContainer'),
  previewBtn: $('#previewBtn'),
  preview: $('#imagePreview'),
  replaceOverlay: $('#replaceOverlay'),
  deleteImage: $('#deleteImageBtn'),
  imageStatus: $('#imageStatus')
};

const sounds = { buzzer: new Audio('/sounds/buzzer.mp3'), correct: new Audio('/sounds/correct.mp3'), wrong: new Audio('/sounds/wrong.mp3') };
sounds.buzzer.volume = 0.17;
sounds.correct.volume = 0.1;
sounds.wrong.volume = 0.1;

const socket = connect();
let state = null;
let selectedPoints = Number(storage.get('selectedPoints')) || 0;
let questionDirty = false;
const cards = new Map();

// Alle Moderator-Aktionen laufen hierüber: einheitliche Fehleranzeige und Sitzungsprüfung.
async function act(event, payload, successMessage) {
  const result = await request(socket, event, payload);
  if (result.code === 'unauthorized') {
    toast('Deine Anmeldung ist abgelaufen. Bitte melde dich erneut an.', 'error');
    setTimeout(() => window.location.assign('/login.html?next=/moderator.html'), 1200);
    return result;
  }
  report(result, successMessage);
  return result;
}

socket.on('session', ({ isModerator }) => {
  if (!isModerator) window.location.assign('/login.html?next=/moderator.html');
});

trackConnection(socket, els.conn);

els.logout.addEventListener('click', async () => {
  await fetch('/api/mod/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  window.location.assign('/login.html');
});

// -------------------------------------------------------------- Frage
function renderQuestionLive() {
  const shown = state ? state.question : '';
  els.questionLive.hidden = !shown || els.questionInput.value.trim() !== shown.trim();
}

async function sendQuestion() {
  const result = await act('question:set', els.questionInput.value, els.questionInput.value.trim() ? 'Frage wird angezeigt.' : 'Frage entfernt.');
  if (result.ok) questionDirty = false;
}

els.questionInput.addEventListener('input', () => {
  questionDirty = true;
  renderQuestionLive();
});
// Enter sendet wie bisher, Umschalt+Enter macht eine neue Zeile.
els.questionInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    els.questionForm.requestSubmit();
  }
});
els.questionForm.addEventListener('submit', (event) => {
  event.preventDefault();
  sendQuestion();
});
els.clearQuestion.addEventListener('click', () => {
  els.questionInput.value = '';
  sendQuestion();
  els.questionInput.focus();
});

// ------------------------------------------------------------- Punkte
function renderPointButtons() {
  els.points.replaceChildren(...Array.from({ length: 10 }, (_, index) => {
    const value = index + 1;
    return h('button', {
      type: 'button',
      class: 'point',
      text: value,
      'aria-pressed': String(value === selectedPoints),
      'aria-label': `${value} Punkt${value === 1 ? '' : 'e'}`,
      onclick: () => {
        selectedPoints = value;
        storage.set('selectedPoints', value);
        renderPointButtons();
        renderBuzzer();
      }
    });
  }));
}

// ------------------------------------------------------------- Buzzer
els.correct.addEventListener('click', () => act('buzzer:correct', selectedPoints));
els.wrong.addEventListener('click', () => act('buzzer:wrong'));
els.release.addEventListener('click', () => act('buzzer:release'));

function renderBuzzer() {
  if (!state) return;
  const { locked, winnerId, winnerName } = state.buzzer;
  const winner = state.players.find((player) => player.id === winnerId);
  const justBuzzed = locked && els.winnerName.hidden;
  els.waiting.hidden = locked;
  els.winnerName.hidden = !locked;
  els.winnerHint.hidden = !locked;
  els.judge.hidden = !locked;
  setText(els.winnerName, winnerName || '(Spieler entfernt)');
  if (justBuzzed) animate(els.winnerName, 'rise');
  renderWinnerAnswer(winner);
  els.correct.disabled = !selectedPoints;
  setText(els.correctPoints, selectedPoints ? `+${selectedPoints} für ${winnerName || 'Spieler'}` : 'erst Punkte wählen');
  els.correct.title = selectedPoints ? `${winnerName || 'Spieler'} erhält ${selectedPoints} Punkte` : 'Bitte zuerst unten eine Punktzahl wählen';
}

function renderWinnerAnswer(winner) {
  const answer = winner && winner.answer ? winner.answer.trim() : '';
  els.winnerAnswer.hidden = !state.buzzer.locked;
  if (!answer) {
    els.winnerAnswer.replaceChildren(h('span', { class: 'muted', text: 'noch keine Antwort' }));
  } else {
    els.winnerAnswer.replaceChildren('Antwort: ', h('strong', { text: `„${answer}“` }));
  }
}

// ------------------------------------------------------------ Spieler
function createCard(player) {
  const mark = h('span', { class: 'mark-slot' });
  const name = h('span', { class: 'pname' });
  const answer = h('span', { class: 'panswer' });
  const score = h('span', { class: 'pscore' });
  const minus = h('button', { type: 'button', class: 'round-btn', text: '−', 'aria-label': `${player.name}: 1 Punkt abziehen`, onclick: () => act('player:adjust', { playerId: player.id, field: 'score', delta: -1 }) });
  const plus = h('button', { type: 'button', class: 'round-btn', text: '+', 'aria-label': `${player.name}: 1 Punkt hinzufügen`, onclick: () => act('player:adjust', { playerId: player.id, field: 'score', delta: 1 }) });
  const remove = h('button', {
    type: 'button',
    class: 'remove-btn',
    text: '✕',
    'aria-label': `${player.name} aus dem Spiel entfernen`,
    title: 'Spieler entfernen',
    onclick: async () => {
      const choice = await confirmDialog({
        title: 'Spieler entfernen?',
        message: `${player.name} wird aus dem Spiel entfernt und der Platz freigegeben.`,
        details: ['Punkte, Münzen und Hinweise dieses Spielers gehen verloren.', 'Der Spieler kann danach neu beitreten.'],
        actions: [{ id: 'remove', label: 'Entfernen', variant: 'danger' }]
      });
      if (choice === 'remove') act('player:remove', player.id);
    }
  });
  const root = h('article', { class: 'player-row' },
    h('span', { class: 'pwho' }, mark, name),
    answer,
    score,
    h('span', { class: 'adjust' }, minus, plus, remove)
  );
  return { root, mark, name, answer, score, color: null };
}

function renderAnswer(card, player) {
  if (!player.online) {
    card.answer.replaceChildren(h('span', { class: 'muted', text: player.answer ? `offline · ${player.answer}` : 'offline' }));
  } else if (player.answer) {
    card.answer.replaceChildren(h('span', { class: 'muted', text: 'Antwort: ' }), h('strong', { text: player.answer }));
  } else {
    card.answer.replaceChildren(h('span', { class: 'muted', text: 'noch keine Antwort' }));
  }
}

function renderPlayers() {
  const ids = new Set(state.players.map((player) => player.id));
  for (const [id, card] of cards) {
    if (!ids.has(id)) {
      card.root.remove();
      cards.delete(id);
    }
  }
  state.players.forEach((player, index) => {
    let card = cards.get(player.id);
    if (!card) {
      card = createCard(player);
      cards.set(player.id, card);
    }
    if (card.color !== player.color) {
      card.mark.replaceChildren(playerMark(player.color));
      card.color = player.color;
    }
    setText(card.name, player.name);
    setNumber(card.score, player.score);
    renderAnswer(card, player);
    card.root.classList.toggle('is-offline', !player.online);
    card.root.classList.toggle('is-winner', state.buzzer.locked && state.buzzer.winnerId === player.id);
    if (els.players.children[index] !== card.root) els.players.insertBefore(card.root, els.players.children[index] || null);
  });
  setText(els.playerCount, `(${state.players.length}/${state.rules.maxPlayers})`);
  els.noPlayers.hidden = state.players.length > 0;
}

socket.on('answer', ({ playerId, answer }) => {
  const player = state && state.players.find((entry) => entry.id === playerId);
  if (!player) return;
  player.answer = answer;
  const card = cards.get(playerId);
  if (card) renderAnswer(card, player);
  if (state.buzzer.locked && state.buzzer.winnerId === playerId) renderWinnerAnswer(player);
});

// ------------------------------------------------------ Spielsteuerung
els.clearAnswers.addEventListener('click', async () => {
  const choice = await confirmDialog({
    title: 'Alle Antworten leeren?',
    message: 'Die Antwortfelder aller Spieler werden geleert – im Buzzer- und im TipIt-Modus.',
    actions: [{ id: 'clear', label: 'Antworten leeren', variant: 'primary' }]
  });
  if (choice === 'clear') act('answers:clear', undefined, 'Alle Antworten wurden geleert.');
});

els.resetScores.addEventListener('click', async () => {
  const choice = await confirmDialog({
    title: 'Alle Punkte zurücksetzen?',
    message: 'Die Buzzer-Punkte aller Spieler werden auf 0 gesetzt. TipIt-Münzen bleiben unverändert.',
    actions: [{ id: 'reset', label: 'Punkte zurücksetzen', variant: 'danger' }]
  });
  if (choice === 'reset') act('scores:reset', undefined, 'Alle Punkte wurden zurückgesetzt.');
});

// -------------------------------------------------------------- Bild
async function uploadImage(file) {
  if (!file) return;
  if (!IMAGE_TYPES.includes(file.type)) {
    toast('Nicht unterstütztes Bildformat. Erlaubt sind PNG, JPEG, GIF und WebP.', 'error');
    return;
  }
  if (file.size > MAX_IMAGE_BYTES) {
    toast(`Das Bild ist zu groß (${(file.size / 1024 / 1024).toFixed(1)} MB, max. 2 MB).`, 'error');
    return;
  }
  setText(els.imageStatus, 'Bild wird übertragen …');
  const result = await act('image:set', await file.arrayBuffer(), 'Bild wird allen Spielern angezeigt.');
  setText(els.imageStatus, '');
  els.imageUpload.value = '';
  return result;
}

let currentImageId = null;
function renderImage() {
  if (state.imageId === currentImageId) return;
  currentImageId = state.imageId;
  els.previewContainer.hidden = !currentImageId;
  els.dropZone.hidden = Boolean(currentImageId);
  if (currentImageId) els.preview.src = `/question-image/${encodeURIComponent(currentImageId)}`;
  else els.preview.removeAttribute('src');
}

els.dropZone.addEventListener('click', () => els.imageUpload.click());
els.previewBtn.addEventListener('click', () => els.imageUpload.click());
els.replaceImage.addEventListener('click', () => els.imageUpload.click());
els.imageUpload.addEventListener('change', () => uploadImage(els.imageUpload.files[0]));
els.deleteImage.addEventListener('click', () => act('image:clear', undefined, 'Bild entfernt.'));

for (const zone of [els.dropZone, els.previewBtn]) {
  zone.addEventListener('dragover', (event) => {
    event.preventDefault();
    if (zone === els.dropZone) zone.classList.add('is-over');
    else els.replaceOverlay.hidden = false;
  });
  zone.addEventListener('dragleave', () => {
    zone.classList.remove('is-over');
    els.replaceOverlay.hidden = true;
  });
  zone.addEventListener('drop', (event) => {
    event.preventDefault();
    zone.classList.remove('is-over');
    els.replaceOverlay.hidden = true;
    uploadImage(event.dataTransfer.files[0]);
  });
}

window.addEventListener('paste', (event) => {
  const items = event.clipboardData ? [...event.clipboardData.items] : [];
  const imageItem = items.find((item) => item.kind === 'file' && item.type.startsWith('image/'));
  if (!imageItem) return;
  event.preventDefault();
  uploadImage(imageItem.getAsFile());
});

// ---------------------------------------------------------- Live-Audio
const AUDIO_MIME = 'audio/webm;codecs=opus';
let recorder = null;
let captureStream = null;
let streamId = null;
let sendChain = Promise.resolve();

const audioCaptureSupported = Boolean(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia
  && window.MediaRecorder && MediaRecorder.isTypeSupported(AUDIO_MIME));

function renderAudioButton(live) {
  els.audioBtn.setAttribute('aria-pressed', String(live));
  els.audioBtn.classList.toggle('is-live', live);
  setText(els.audioLabel, live ? 'Audio-Übertragung stoppen' : 'Tab-Audio teilen');
}

if (!audioCaptureSupported) {
  els.audioBtn.disabled = true;
  els.audioBtn.title = 'Audio-Freigabe wird nur in Desktop-Chrome oder -Edge unterstützt.';
}

async function startAudio() {
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true, // nötig, damit der Freigabe-Dialog erscheint
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      systemAudio: 'include'
    });
  } catch {
    return; // Dialog abgebrochen
  }
  if (!stream.getAudioTracks().length) {
    stream.getTracks().forEach((track) => track.stop());
    toast('Kein Audio freigegeben. Bitte im Dialog „Audio teilen“ bzw. „Systemaudio teilen“ aktivieren.', 'error', 6000);
    return;
  }
  stream.getVideoTracks().forEach((track) => track.stop()); // Video wird nicht benötigt

  const result = await act('audio:start');
  if (!result.ok) {
    stream.getTracks().forEach((track) => track.stop());
    return;
  }
  captureStream = stream;
  streamId = result.streamId;
  sendChain = Promise.resolve();
  const currentStreamId = streamId;

  recorder = new MediaRecorder(new MediaStream(stream.getAudioTracks()), { mimeType: AUDIO_MIME, audioBitsPerSecond: 128000 });
  recorder.addEventListener('dataavailable', (event) => {
    if (!event.data.size) return;
    // Reihenfolge der Chunks garantieren (arrayBuffer() ist asynchron).
    sendChain = sendChain
      .then(() => event.data.arrayBuffer())
      .then((data) => { if (streamId === currentStreamId) socket.emit('audio:chunk', { streamId: currentStreamId, data }); })
      .catch(() => {});
  });
  recorder.addEventListener('stop', () => {
    sendChain.then(() => {
      if (streamId === currentStreamId) {
        socket.emit('audio:stop');
        streamId = null;
      }
    });
  });
  stream.getAudioTracks().forEach((track) => track.addEventListener('ended', stopAudio));
  recorder.start(200);
  renderAudioButton(true);
  toast('Audio wird an alle Spieler übertragen.', 'success');
}

function stopAudio() {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  else if (streamId) {
    socket.emit('audio:stop');
    streamId = null;
  }
  if (captureStream) captureStream.getTracks().forEach((track) => track.stop());
  recorder = null;
  captureStream = null;
  renderAudioButton(false);
}

els.audioBtn.addEventListener('click', () => (recorder ? stopAudio() : startAudio()));
socket.on('disconnect', () => { if (recorder) stopAudio(); });

// ---------------------------------------------------------- Rendering
socket.on('state', (next) => {
  state = next;
  if (!questionDirty && document.activeElement !== els.questionInput) els.questionInput.value = state.question;
  renderQuestionLive();
  renderBuzzer();
  renderPlayers();
  renderImage();
});

socket.on('fx', ({ type }) => {
  if (type === 'buzz') play(sounds.buzzer);
  else if (type === 'correct') play(sounds.correct);
  else if (type === 'wrong') play(sounds.wrong);
});

renderPointButtons();
renderAudioButton(false);
