// TipIt – Spieler- und Moderatoransicht
import {
  $, h, setText, setNumber, animate, connect, request, trackConnection, throttle, toast, report, confirmDialog,
  trapFocus, createPlayerSession, storage, acceptFileDrop
} from './common.js';
import { playerMark } from './player-marks.js';
import { glitchIn, glitchOut } from './glitch.js';
import { ARRIVE_KEY } from './dive.js';

const wantsModerator = new URLSearchParams(window.location.search).get('mod') === 'true';
const LOGIN_URL = `/login.html?next=${encodeURIComponent('/tipit.html?mod=true')}`;

const els = {
  conn: $('#connStatus'),
  modBadge: $('#modBadge'),
  backLink: $('#backLink'),
  leaveBtn: $('#leaveBtn'),
  joinView: $('#joinView'),
  joinForm: $('#joinForm'),
  joinBtn: $('#joinBtn'),
  joinError: $('#joinError'),
  nameInput: $('#playerNameInput'),
  gameView: $('#gameView'),
  roundLabel: $('#roundLabel'),
  targetTerm: $('#moderatorTargetTerm'),
  wallet: $('#wallet'),
  myCoins: $('#myCoins'),
  myCoinsOf: $('#myCoinsOf'),
  coinDots: $('#coinDots'),
  myScore: $('#myScore'),
  myPoints: $('#myPoints'),
  toolbar: $('#modToolbar'),
  openConfig: $('#openConfigBtn'),
  openImport: $('#openImportBtn'),
  toggleAnswers: $('#toggleAnswersBtn'),
  resetRound: $('#resetRoundBtn'),
  resetPoints: $('#resetPointsBtn'),
  answerForm: $('#answerForm'),
  answerInput: $('#answerInput'),
  answerNote: $('#answerNote'),
  assignBar: $('#assignBar'),
  assignText: $('#assignText'),
  assignCancel: $('#assignCancelBtn'),
  bonusCard: $('#bonusCard'),
  bonusText: $('#bonusText'),
  revealBonus: $('#revealBonusBtn'),
  hintsList: $('#hintsList'),
  playersList: $('#playersList'),
  noPlayers: $('#noPlayers')
};

const socket = connect();
let isModerator = false;
let state = null;
let selectedHintUid = null; // Moderator: ausgewählter Hinweis für die Zuweisung
let syncAnswerFromServer = false;
const rows = new Map(); // playerId -> Spielerzeile
const cards = []; // Hinweiskarten 1–10

// Preisstufe 1–10 für die Farbe; ungewöhnliche Preise (0 oder über 10) landen am Rand der Palette.
const priceStep = (cost) => Math.min(10, Math.max(1, cost));

const plural = (count, one, many) => `${count} ${count === 1 ? one : many}`;

// Moderator-Aktionen mit einheitlicher Rückmeldung.
async function act(event, payload, successMessage) {
  const result = await request(socket, event, payload);
  if (result.code === 'unauthorized') {
    toast('Deine Moderator-Anmeldung ist abgelaufen.', 'error');
    setTimeout(() => window.location.assign(LOGIN_URL), 1200);
    return result;
  }
  report(result, successMessage);
  return result;
}

// ------------------------------------------------------------ Rollen
socket.on('session', ({ isModerator: authenticated }) => {
  if (wantsModerator && !authenticated) {
    window.location.assign(LOGIN_URL);
    return;
  }
  if (wantsModerator && !isModerator) {
    isModerator = true;
    setupModerator();
  }
});

// ------------------------------------------------- Ankunft per Flug
// Kommt man per Flug von der Buzzer-Seite, ist alles unsichtbar (Klasse arriving,
// gesetzt in theme.js). Sobald feststeht, welche Ansicht gilt, baut sie sich per Glitch auf.
const PRINT = ['var(--red)', 'var(--blue)'];
let arrived = !document.documentElement.classList.contains('arriving');
try { sessionStorage.removeItem(ARRIVE_KEY); } catch { /* egal */ }

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/** Teile der sichtbaren Ansicht, die sich nacheinander per Glitch aufbauen. */
function viewParts(game, start) {
  const content = game
    ? [...$('.tip-main').children, $('.players')].filter((el) => el.getClientRects().length)
    : [els.joinView];
  return content.map((el, index) => ({ el, delay: start + index * 70, duration: 480, strips: game ? 10 : 14, shift: 34 }));
}

function glitchInAll(parts) {
  return parts.map(({ el, delay, ...options }) => {
    const glitch = glitchIn(el, { delay, plates: PRINT, ...options });
    setTimeout(() => glitch.start(), delay);
    return glitch;
  });
}

function arrive() {
  if (arrived) return;
  const game = !els.gameView.hidden;
  if (game ? !state : els.joinView.hidden) return; // Ansicht oder Inhalt stehen noch nicht fest
  arrived = true;
  requestAnimationFrame(() => {
    document.documentElement.classList.remove('arriving');
    if (reducedMotion.matches) return;
    glitchInAll([{ el: $('.topbar'), delay: 0, duration: 300, strips: 4, shift: 18 }, ...viewParts(game, 120)]);
  });
}

// Anmelden bzw. Verlassen: Die alte Ansicht zerfällt per Glitch (wie auf der
// Buzzer-Seite), danach baut sich die neue Stück für Stück auf.
const CHANGE_OUT = 380;
let change = null; // { from, to, timer, glitches }

function finishChange() {
  if (!change) return;
  const { from, to, timer, glitches } = change;
  change = null;
  clearTimeout(timer);
  for (const glitch of glitches) glitch.cancel();
  from.hidden = true;
  from.inert = false;
  to.hidden = false;
  to.inert = false;
}

function showView(view) {
  const game = view === 'game';
  const [from, to] = game ? [els.joinView, els.gameView] : [els.gameView, els.joinView];
  if (change && change.to === to) return; // läuft bereits dorthin
  finishChange();
  // Beim Laden der Seite (oder während der Ankunft per Flug) einfach umschalten
  if (from.hidden || !arrived || document.documentElement.classList.contains('arriving') || reducedMotion.matches) {
    from.hidden = true;
    to.hidden = false;
    return;
  }
  from.inert = true;
  const out = glitchOut(from, { duration: CHANGE_OUT, strips: game ? 14 : 10, shift: 34, plates: PRINT });
  change = { from, to, glitches: [out], timer: 0 };
  change.timer = setTimeout(() => {
    const current = change;
    out.cancel();
    from.hidden = true;
    from.inert = false;
    // Gesperrt, bis der Aufbau steht: Solange liegen Bild-Kopien der Felder darüber
    to.inert = true;
    to.hidden = false;
    if (game && state) render(); // erst jetzt sichtbar: z. B. abgeschnittene Hinweistexte neu messen
    const parts = viewParts(game, 0);
    current.glitches = glitchInAll(parts);
    const end = Math.max(0, ...parts.map(({ delay, duration }) => delay + duration));
    current.timer = setTimeout(() => {
      to.inert = false;
      if (change === current) change = null;
    }, end + 50);
  }, CHANGE_OUT);
}
// Sicherheitsnetz, falls der Server nicht antwortet
setTimeout(() => {
  if (arrived) return;
  arrived = true;
  document.documentElement.classList.remove('arriving');
}, 3000);

const session = wantsModerator ? null : createPlayerSession(socket, {
  onJoined() {
    els.leaveBtn.hidden = false;
    els.joinError.textContent = '';
    syncAnswerFromServer = true;
    showView('game');
    render();
  },
  onSignedOut(message) {
    showView('join');
    els.leaveBtn.hidden = true;
    els.joinError.textContent = message || '';
    if (!els.nameInput.value) els.nameInput.value = session.savedName();
    arrive();
  }
});

if (session) {
  if (!storage.get('bzzr.playerToken')) {
    els.joinView.hidden = false;
    els.nameInput.value = session.savedName();
    arrive();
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
  });
  els.leaveBtn.addEventListener('click', async () => {
    await session.leave();
    toast('Du hast das Spiel verlassen.', 'info');
  });
}

const myId = () => (session ? session.playerId : null);
const me = () => (state && myId() ? state.players.find((player) => player.id === myId()) : null);

function setupModerator() {
  document.body.classList.add('is-mod');
  els.modBadge.hidden = false;
  els.backLink.href = '/moderator.html';
  els.backLink.textContent = 'Mod Office';
  els.joinView.hidden = true;
  els.gameView.hidden = false;
  els.toolbar.hidden = false;
  els.revealBonus.hidden = false;
  els.targetTerm.hidden = false;
  els.hintsList.classList.add('mod-cards');
  // Karten wurden evtl. schon als Spieleransicht gebaut – neu aufbauen.
  cards.length = 0;
  els.hintsList.replaceChildren();
  for (const refs of rows.values()) refs.root.remove();
  rows.clear();
  setupModeratorControls();
  setupConfigEditor();
  setupImport();
  render();
}

trackConnection(socket, els.conn);

// ------------------------------------------------------------- Antwort
const sendAnswer = throttle((text) => socket.emit('answer:set', text), 120);
els.answerInput.addEventListener('input', () => {
  sendAnswer(els.answerInput.value);
  const own = me();
  if (own) {
    own.answer = els.answerInput.value;
    const refs = rows.get(own.id);
    if (refs) updateAnswer(refs, own);
  }
});
els.answerForm.addEventListener('submit', (event) => event.preventDefault());

socket.on('answers:cleared', () => {
  els.answerInput.value = '';
  if (state) for (const player of state.players) player.answer = '';
  if (state) renderPlayers();
});

socket.on('answer', ({ playerId, answer }) => {
  if (!state) return;
  const player = state.players.find((entry) => entry.id === playerId);
  if (!player) return;
  player.answer = answer;
  const refs = rows.get(playerId);
  if (refs) updateAnswer(refs, player); // nur dieses Feld aktualisieren – kein Neuaufbau
});

// --------------------------------------------------------- Kopfbereich
function renderHead() {
  const { tipit, rules } = state;
  els.roundLabel.replaceChildren('Set ', h('b', { text: tipit.roundName || String(tipit.roundNumber) }));
  if (isModerator) {
    els.targetTerm.replaceChildren(tipit.targetTerm
      ? h('span', {}, 'Gesuchter Begriff: ', h('span', { class: 'mark', text: tipit.targetTerm }))
      : h('span', { class: 'muted', text: 'Kein Begriff festgelegt – unter „Sets bearbeiten“ eintragen.' }));
    const revealed = tipit.answersRevealed;
    setText(els.toggleAnswers, revealed ? 'Tipps verbergen' : 'Tipps aufdecken');
    els.toggleAnswers.setAttribute('aria-pressed', String(revealed));
    return;
  }
  const own = me();
  els.wallet.hidden = !own;
  els.myScore.hidden = !own;
  els.answerForm.hidden = !own;
  if (!own) return;
  setNumber(els.myCoins, own.coins);
  setText(els.myCoinsOf, `von ${rules.startCoins} ${own.coins === 1 && rules.startCoins === 1 ? 'Münze' : 'Münzen'}`);
  const total = Math.max(rules.startCoins, own.coins);
  if (els.coinDots.children.length !== total) els.coinDots.replaceChildren(...Array.from({ length: total }, () => h('i')));
  [...els.coinDots.children].forEach((dot, index) => dot.classList.toggle('spent', index >= own.coins));
  setNumber(els.myPoints, own.tipitPoints);

  if (own.solvedPoints !== null && own.solvedPoints !== undefined) {
    setText(els.answerNote, `gelöst · +${plural(own.solvedPoints, 'Punkt', 'Punkte')}`);
    els.answerNote.dataset.tone = 'solved';
  } else if (tipit.answersRevealed) {
    setText(els.answerNote, 'aufgedeckt – alle sehen deinen Tipp');
    els.answerNote.dataset.tone = 'open';
  } else {
    setText(els.answerNote, 'nur die Moderation sieht ihn');
    delete els.answerNote.dataset.tone;
  }
  if (syncAnswerFromServer) {
    syncAnswerFromServer = false;
    if (document.activeElement !== els.answerInput) els.answerInput.value = own.answer || '';
  }
}

function renderBonus() {
  const { bonusRevealed, bonusText } = state.tipit;
  const justRevealed = bonusRevealed && els.bonusText.textContent !== '' && els.bonusCard.dataset.revealed === 'false';
  els.bonusCard.dataset.revealed = String(bonusRevealed);
  if (bonusRevealed) setText(els.bonusText, bonusText || '–');
  else if (isModerator) setText(els.bonusText, bonusText ? `${bonusText}  (noch verdeckt)` : 'Kein Bonus festgelegt');
  else setText(els.bonusText, 'noch verdeckt');
  if (justRevealed) {
    animate($('.star', els.bonusCard), 'star');
    animate(els.bonusText, 'rise');
  }
  if (isModerator) {
    setText(els.revealBonus, bonusRevealed ? 'Wieder verdecken' : 'Für alle aufdecken');
    els.revealBonus.setAttribute('aria-pressed', String(bonusRevealed));
  }
}

// --------------------------------------------------------- Hinweiskarten
const hintById = (uid) => (state ? state.tipit.hints.find((hint) => hint.uid === uid) : null);
const playerById = (id) => (state ? state.players.find((player) => player.id === id) : null);

function selectHint(uid) {
  selectedHintUid = selectedHintUid === uid ? null : uid;
  renderHints();
  renderPlayers();
  renderAssignBar();
}

function showHintText(hint, text) {
  confirmDialog({
    title: hint.title,
    message: text || 'Den Text sieht nur, wer diesen Hinweis bekommt.',
    actions: [],
    cancelLabel: 'Schließen'
  });
}

function createCard(index) {
  const refs = {
    price: h('span', { class: 'card-price' }),
    title: h('h3'),
    text: h('p', { class: 'card-text' }),
    foot: h('div', { class: 'card-foot' }),
    stamp: null,
    select: null
  };
  refs.more = h('button', { type: 'button', class: 'card-more', text: 'mehr', 'aria-label': `mehr zu Hinweis ${index}`, hidden: true });
  refs.more.addEventListener('click', () => {
    const hint = state.tipit.hints[index - 1];
    showHintText(hint, refs.fullText);
  });
  refs.root = h('article', { class: 'card' },
    h('div', { class: 'card-top' }, refs.price), refs.title, refs.text, refs.foot);

  if (isModerator) {
    refs.select = h('button', { type: 'button', class: 'card-select' });
    refs.root.prepend(refs.select);
    refs.select.addEventListener('click', () => {
      const hint = state.tipit.hints[index - 1];
      if (!hint.ownerId) selectHint(hint.uid);
    });
    refs.root.addEventListener('dragstart', (event) => {
      const hint = state.tipit.hints[index - 1];
      if (hint.ownerId) return event.preventDefault();
      event.dataTransfer.setData('text/plain', hint.uid);
      event.dataTransfer.effectAllowed = 'move';
      refs.root.classList.add('is-dragging');
    });
    refs.root.addEventListener('dragend', () => refs.root.classList.remove('is-dragging'));
  }
  return refs;
}

function renderHints() {
  const own = myId();
  const ownTexts = new Map((state.me ? state.me.hints : []).map((hint) => [hint.uid, hint.text]));
  state.tipit.hints.forEach((hint) => {
    let refs = cards[hint.index - 1];
    if (!refs) {
      refs = createCard(hint.index);
      cards[hint.index - 1] = refs;
      els.hintsList.append(refs.root);
    }
    const owner = hint.ownerId ? playerById(hint.ownerId) : null;
    const mine = !isModerator && Boolean(own) && hint.ownerId === own;
    const status = mine ? 'mine' : hint.ownerId ? 'taken' : 'free';
    const text = isModerator ? hint.text : mine ? ownTexts.get(hint.uid) : null;
    const selected = hint.uid === selectedHintUid;

    refs.root.className = `card ${status}${selected ? ' selected' : ''}`;
    refs.root.dataset.price = priceStep(hint.cost);
    refs.price.replaceChildren(String(hint.cost), h('i', { 'aria-hidden': 'true' }), h('span', { class: 'sr-only', text: hint.cost === 1 ? ' Münze' : ' Münzen' }));
    setText(refs.title, hint.title);
    refs.title.title = hint.title;

    refs.text.hidden = !text;
    setText(refs.text, text || '');
    refs.fullText = text || '';

    // Fußzeile: Status bzw. Besitzer
    const footKey = `${status}|${hint.ownerName || ''}|${owner ? owner.color : ''}`;
    if (refs.footKey !== footKey) {
      const changed = refs.footKey !== undefined; // beim ersten Aufbau nichts bewegen
      refs.footKey = footKey;
      const parts = [];
      if (status === 'mine') parts.push(h('span', { class: 'mine-tag', text: 'dein Hinweis' }));
      else if (status === 'free' && isModerator) parts.push(h('span', { text: 'frei' }));
      else if (isModerator) parts.push(h('span', { class: 'owner' }, owner ? playerMark(owner.color) : null, h('span', { text: hint.ownerName })));
      refs.foot.replaceChildren(...parts, refs.more);
      if (refs.stamp) refs.stamp.remove();
      refs.stamp = null;
      // Spieler sehen fremde Hinweise nur als Stempel mit Zeichen und Namen.
      if (status === 'taken' && !isModerator) {
        refs.stamp = h('span', { class: 'stamp', 'aria-hidden': 'true' }, owner ? playerMark(owner.color) : null, h('b', { text: hint.ownerName }));
        refs.root.append(refs.stamp);
        if (changed) animate(refs.stamp, 'stamp');
      } else if (changed && status !== 'free') {
        animate(status === 'mine' ? refs.root : refs.foot, 'pop');
      }
    }

    const label = status === 'mine'
      ? `Hinweis ${hint.index}: ${hint.title} – dein Hinweis`
      : status === 'taken'
        ? `Hinweis ${hint.index}: ${hint.title} – vergeben an ${hint.ownerName}`
        : `Hinweis ${hint.index}: ${hint.title}, kostet ${plural(hint.cost, 'Münze', 'Münzen')}`;
    refs.root.setAttribute('aria-label', label);
    if (refs.select) {
      refs.select.disabled = Boolean(hint.ownerId);
      refs.select.setAttribute('aria-pressed', String(selected));
      refs.select.setAttribute('aria-label', hint.ownerId ? label : `${label} – zum Vergeben auswählen`);
      refs.root.draggable = !hint.ownerId;
    }
  });
  if (selectedHintUid && !state.tipit.hints.some((hint) => hint.uid === selectedHintUid && !hint.ownerId)) selectedHintUid = null;
  requestAnimationFrame(measureClipping);
}

// Feste Kartenhöhe: Wo der Text nicht ganz passt, wird er ausgeblendet und „mehr“ erscheint.
function measureClipping() {
  // Erst alles messen, dann alles ändern – sonst rechnet der Browser das Layout pro Karte neu.
  const measured = cards.filter(Boolean).map((refs) => ({
    refs,
    clipped: !refs.text.hidden && refs.text.scrollHeight > refs.text.clientHeight + 1,
    titleClipped: refs.title.scrollHeight > refs.title.clientHeight + 1
  }));
  for (const { refs, clipped, titleClipped } of measured) {
    refs.text.classList.toggle('is-clipped', clipped);
    refs.more.hidden = !(clipped || titleClipped);
  }
}
let resizeTimer = null;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(measureClipping, 120);
});

// --------------------------------------------------------- Spielerzeilen
function assignCheck(player) {
  const hint = hintById(selectedHintUid);
  if (!hint) return null;
  if (hint.ownerId) return { ok: false, reason: 'bereits vergeben' };
  if (player.solvedPoints !== null && player.solvedPoints !== undefined) return { ok: false, reason: 'hat schon gelöst' };
  if (player.hints.length >= state.rules.maxHints) return { ok: false, reason: `${state.rules.maxHints} von ${state.rules.maxHints} Hinweisen` };
  if (player.coins < hint.cost) return { ok: false, reason: `zu wenig Münzen (${player.coins} von ${hint.cost})` };
  return { ok: true, hint };
}

function assign(playerId, hintUid) {
  selectedHintUid = null;
  renderAssignBar();
  return act('tipit:assign', { playerId, hintUid });
}

async function undoAssignment(player, hint) {
  const full = hintById(hint.uid);
  const cost = full ? full.cost : 0;
  const choice = await confirmDialog({
    title: 'Hinweis zurücknehmen?',
    message: `Hinweis „${hint.title}“ wird ${player.name} wieder weggenommen.`,
    details: [`${player.name} bekommt ${plural(cost, 'Münze', 'Münzen')} zurück.`, 'Der Hinweis ist danach wieder frei.'],
    actions: [{ id: 'undo', label: 'Zurücknehmen', variant: 'danger' }]
  });
  if (choice === 'undo') act('tipit:unassign', hint.uid);
}

function createRow(player) {
  const isOwn = player.id === myId();
  const refs = {
    isOwn,
    markSlot: h('span', { class: 'mark-slot' }),
    name: h('span', { class: 'pl-name' }),
    coins: h('b'),
    points: h('b'),
    tokens: h('div', { class: 'tokens' }),
    answer: h('p', { class: 'pl-ans' }),
    actions: h('div', { class: 'pl-actions' })
  };
  let coinBox = refs.coins;
  if (isModerator) {
    refs.minus = h('button', { type: 'button', text: '−', onclick: () => act('player:adjust', { playerId: player.id, field: 'coins', delta: -1 }) });
    refs.plus = h('button', { type: 'button', text: '+', onclick: () => act('player:adjust', { playerId: player.id, field: 'coins', delta: 1 }) });
    coinBox = h('span', { class: 'adj' }, refs.minus, refs.coins, refs.plus);
  }
  refs.root = h('article', { class: 'pl' },
    h('div', { class: 'pl-top' }, refs.markSlot, refs.name,
      h('span', { class: 'pl-num' }, coinBox, h('span', { text: 'Münzen' })),
      h('span', { class: 'pl-num' }, refs.points, h('span', { text: 'Punkte' }))),
    refs.tokens, refs.answer, refs.actions);

  if (isModerator) {
    refs.root.addEventListener('dragover', (event) => {
      event.preventDefault();
      refs.root.classList.add('is-drop');
    });
    refs.root.addEventListener('dragleave', () => refs.root.classList.remove('is-drop'));
    refs.root.addEventListener('drop', (event) => {
      event.preventDefault();
      refs.root.classList.remove('is-drop');
      const hintUid = event.dataTransfer.getData('text/plain');
      if (hintUid) assign(player.id, hintUid);
    });
  }
  return refs;
}

function updateAnswer(refs, player) {
  const solved = player.solvedPoints !== null && player.solvedPoints !== undefined;
  const parts = [];
  if (!player.online) parts.push('offline');
  else if (solved) parts.push(h('span', { class: 'solved-tag', text: `gelöst · +${plural(player.solvedPoints, 'Punkt', 'Punkte')}` }));
  if (refs.isOwn && !isModerator) {
    if (!solved) parts.push(player.answer ? h('span', {}, 'dein Tipp: ', h('b', { text: `„${player.answer}“` })) : 'noch kein Tipp');
  } else if (typeof player.answer === 'string') {
    if (!solved || isModerator) {
      if (parts.length) parts.push(' · ');
      parts.push(player.answer ? h('span', {}, 'Tipp: ', h('b', { text: `„${player.answer}“` })) : 'noch kein Tipp');
    }
  } else if (!solved && player.online) {
    parts.push('Tipp verdeckt');
  }
  refs.answer.replaceChildren(...parts);
}

function updateRow(refs, player) {
  const solved = player.solvedPoints !== null && player.solvedPoints !== undefined;
  const justSolved = solved && refs.wasSolved === false;
  refs.wasSolved = solved;
  if (refs.color !== player.color) {
    refs.color = player.color;
    refs.markSlot.replaceChildren(playerMark(player.color));
  }
  refs.name.replaceChildren(player.name, refs.isOwn && !isModerator ? h('small', { text: 'du' }) : '');
  refs.name.title = player.name;
  setNumber(refs.coins, player.coins);
  setNumber(refs.points, player.tipitPoints);
  refs.root.classList.toggle('is-offline', !player.online);
  refs.root.classList.toggle('is-solved', solved);
  if (refs.minus) {
    refs.minus.disabled = player.coins <= 0;
    refs.minus.setAttribute('aria-label', `${player.name}: 1 Münze abziehen`);
    refs.plus.setAttribute('aria-label', `${player.name}: 1 Münze hinzufügen`);
  }

  // Hinweis-Marken (2 Plätze)
  const costOf = (hint) => (hintById(hint.uid) || { cost: 1 }).cost;
  const priceOf = (hint) => priceStep(costOf(hint));
  const tokenKey = JSON.stringify(player.hints.map((hint) => [hint, costOf(hint)])) + isModerator;
  if (refs.tokenKey !== tokenKey) {
    const before = refs.tokenUids; // undefined beim ersten Aufbau
    refs.tokenKey = tokenKey;
    refs.tokenUids = new Set(player.hints.map((hint) => hint.uid));
    const tokens = [];
    for (let slot = 0; slot < state.rules.maxHints; slot += 1) {
      const hint = player.hints[slot];
      if (!hint) {
        tokens.push(h('span', { class: 'token empty', text: 'frei' }));
      } else if (isModerator) {
        tokens.push(h('button', {
          type: 'button',
          class: 'token',
          dataset: { price: priceOf(hint) },
          title: 'Zurücknehmen',
          'aria-label': `Hinweis ${hint.index} „${hint.title}“ von ${player.name} zurücknehmen`,
          onclick: () => undoAssignment(player, hint)
        }, h('b', { text: costOf(hint) }), h('span', { text: hint.title }), h('span', { class: 'x', text: '×', 'aria-hidden': 'true' })));
      } else {
        tokens.push(h('span', { class: 'token', dataset: { price: priceOf(hint) } }, h('b', { text: costOf(hint) }), h('span', { text: hint.title })));
      }
    }
    refs.tokens.replaceChildren(...tokens);
    if (before) player.hints.forEach((hint, slot) => { if (!before.has(hint.uid)) animate(tokens[slot], 'pop'); });
  }
  updateAnswer(refs, player);
  if (justSolved) animate($('.solved-tag', refs.answer), 'pop');

  if (isModerator) {
    const actions = [];
    const check = selectedHintUid && !solved ? assignCheck(player) : null;
    if (check && check.ok) {
      actions.push(h('button', {
        type: 'button',
        class: 'btn btn-sm give',
        text: 'Hinweis geben',
        onclick: () => assign(player.id, check.hint.uid)
      }));
    } else if (check) {
      actions.push(h('span', { class: 'pl-reason', text: `Nicht möglich: ${check.reason}` }));
    }
    if (solved) {
      actions.push(h('button', { type: 'button', class: 'btn-quiet', text: 'Wertung zurücknehmen', onclick: () => undoCorrect(player) }));
    } else {
      actions.push(h('button', {
        type: 'button',
        class: 'btn btn-sm right',
        text: `Richtig · +${plural(player.coins, 'Punkt', 'Punkte')}`,
        onclick: () => act('tipit:correct', player.id)
      }));
    }
    // Nur neu aufbauen, wenn sich etwas geändert hat (Fokus bleibt sonst erhalten).
    const key = actions.map((node) => node.textContent).join('|');
    if (refs.actionsKey !== key) {
      refs.actionsKey = key;
      refs.actions.replaceChildren(...actions);
    }
  }
}

async function undoCorrect(player) {
  const choice = await confirmDialog({
    title: 'Wertung zurücknehmen?',
    message: `${player.name} verliert die ${plural(player.solvedPoints, 'Punkt', 'Punkte')} aus diesem Set wieder.`,
    actions: [{ id: 'undo', label: 'Zurücknehmen', variant: 'danger' }]
  });
  if (choice === 'undo') act('tipit:uncorrect', player.id);
}

function renderPlayers() {
  const ids = new Set(state.players.map((player) => player.id));
  for (const [id, refs] of rows) {
    if (!ids.has(id)) {
      refs.root.remove();
      rows.delete(id);
    }
  }
  // Eigene Zeile zuerst, danach in Beitrittsreihenfolge.
  const ordered = [...state.players].sort((a, b) => (b.id === myId()) - (a.id === myId()));
  ordered.forEach((player, index) => {
    let refs = rows.get(player.id);
    if (refs && refs.isOwn !== (player.id === myId())) {
      refs.root.remove();
      refs = null;
    }
    if (!refs) {
      refs = createRow(player);
      rows.set(player.id, refs);
    }
    updateRow(refs, player);
    // Nur verschieben, wenn nötig – so bleibt der Fokus erhalten.
    if (els.playersList.children[index] !== refs.root) els.playersList.insertBefore(refs.root, els.playersList.children[index] || null);
  });
  els.noPlayers.hidden = state.players.length > 0;
}

function renderAssignBar() {
  if (!isModerator) return;
  const hint = hintById(selectedHintUid);
  els.assignBar.hidden = !hint;
  if (hint) setText(els.assignText, `„${hint.title}“ ausgewählt – beim Spieler auf „Hinweis geben“ tippen oder die Karte hinüberziehen.`);
}

function render() {
  if (!state) return;
  renderHead();
  renderBonus();
  renderHints();
  renderPlayers();
  renderAssignBar();
  if (isModerator) refreshEditorPurchases();
  arrive();
}

socket.on('state', (next) => {
  state = next;
  render();
});

// ------------------------------------------------- Moderator-Steuerung
function setupModeratorControls() {
  els.revealBonus.addEventListener('click', () => act('tipit:bonus', !state.tipit.bonusRevealed));
  els.toggleAnswers.addEventListener('click', () => act('tipit:answers', !state.tipit.answersRevealed));
  els.assignCancel.addEventListener('click', () => selectHint(null));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && selectedHintUid && $('#configModal').hidden && $('#importModal').hidden) selectHint(null);
  });

  els.resetRound.addEventListener('click', async () => {
    const choice = await confirmDialog({
      title: 'Runde neu starten?',
      message: 'Das aktuelle Set beginnt für alle von vorn.',
      details: [
        `Alle haben wieder ${state.rules.startCoins} Münzen, alle Hinweise sind wieder frei.`,
        'Bonus und Tipps werden verdeckt, die Tipps geleert.',
        'Bereits vergebene Punkte bleiben bestehen.'
      ],
      actions: [{ id: 'reset', label: 'Neu starten', variant: 'danger' }]
    });
    if (choice === 'reset') act('tipit:reset-round', undefined, 'Die Runde beginnt von vorn.');
  });

  els.resetPoints.addEventListener('click', async () => {
    const choice = await confirmDialog({
      title: 'TipIt-Punkte zurücksetzen?',
      message: 'Alle Spieler stehen danach wieder bei 0 Punkten. Die Buzzer-Punkte bleiben unberührt.',
      actions: [{ id: 'reset', label: 'Punkte zurücksetzen', variant: 'danger' }]
    });
    if (choice === 'reset') act('tipit:reset-points', undefined, 'Alle TipIt-Punkte stehen wieder auf 0.');
  });
}

// ---------------------------------------------------------- Dialoge
function setupModal(modal, close) {
  modal.addEventListener('mousedown', (event) => { if (event.target === modal) close(); });
  modal.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else {
      trapFocus(modal, event);
    }
  });
}

// -------------------------------------------------------- Set-Editor
let roundsData = null; // { revision, activeRoundId, rounds }
const editor = { roundId: null, revision: null, baseline: null, pendingSelectId: null, opener: null };

function setupConfigEditor() {
  els.configModal = $('#configModal');
  Object.assign(els, {
    setSelect: $('#setSelect'),
    newSet: $('#newSetBtn'),
    deleteSet: $('#deleteSetBtn'),
    setStatus: $('#setStatus'),
    cfgName: $('#cfgName'),
    cfgTarget: $('#cfgTargetTerm'),
    cfgBonus: $('#cfgBonusHint'),
    cfgHints: $('#cfgHintsContainer'),
    dirty: $('#dirtyIndicator'),
    closeConfig: $('#closeConfigBtn'),
    cancelConfig: $('#cancelConfigBtn'),
    saveConfig: $('#saveConfigBtn'),
    activateConfig: $('#activateConfigBtn')
  });

  // 10 feste Eingabezeilen (einmalig erzeugt)
  editor.rows = Array.from({ length: 10 }, (_, i) => {
    const index = i + 1;
    const title = h('input', { type: 'text', class: 'field field-strong', maxlength: '60', placeholder: 'Titel', 'aria-label': `Hinweis ${index}: Titel`, autocomplete: 'off' });
    const text = h('input', { type: 'text', class: 'field', maxlength: '300', placeholder: 'Text des Hinweises …', 'aria-label': `Hinweis ${index}: Text`, autocomplete: 'off' });
    const cost = h('input', { type: 'number', class: 'field', min: '0', max: '99', step: '1', inputmode: 'numeric', 'aria-label': `Hinweis ${index}: Preis in Münzen` });
    const owner = h('p', { class: 'owner-note', hidden: true });
    els.cfgHints.append(h('div', { class: 'hint-row' },
      h('span', { class: 'card-num', text: index, 'aria-hidden': 'true' }),
      h('div', { class: 'title-cell' }, title),
      h('div', { class: 'text-cell' }, text),
      h('div', { class: 'cost' }, cost),
      owner));
    return { title, text, cost, owner };
  });

  els.openConfig.addEventListener('click', () => openEditor(els.openConfig));
  els.closeConfig.addEventListener('click', () => closeEditor());
  els.cancelConfig.addEventListener('click', () => closeEditor());
  setupModal(els.configModal, () => closeEditor());
  els.configModal.addEventListener('input', updateDirty);
  els.setSelect.addEventListener('change', async () => {
    const target = els.setSelect.value;
    els.setSelect.value = editor.roundId;
    if (await confirmDiscard()) loadRound(target);
  });
  els.newSet.addEventListener('click', async () => {
    if (!(await confirmDiscard())) return;
    const result = await act('tipit:round-create', undefined, 'Neues Set angelegt.');
    if (result.ok) {
      editor.pendingSelectId = result.roundId;
      selectPendingRound();
    }
  });
  els.deleteSet.addEventListener('click', deleteCurrentRound);
  els.saveConfig.addEventListener('click', () => saveCurrentRound());
  els.activateConfig.addEventListener('click', activateCurrentRound);
}

socket.on('tipit:rounds', (data) => {
  roundsData = data;
  if (!isModerator || !els.configModal || els.configModal.hidden) return;
  renderSetSelect();
  if (selectPendingRound()) return;
  const round = currentRound();
  if (!round) {
    toast('Das bearbeitete Set wurde gelöscht.', 'info');
    loadRound(roundsData.activeRoundId);
  } else if (round.revision !== editor.revision && !isDirty()) {
    loadRound(round.id); // anderswo gespeichert, hier unverändert → aktuellen Stand übernehmen
  } else {
    updateEditorMeta();
  }
});

const currentRound = () => (roundsData ? roundsData.rounds.find((round) => round.id === editor.roundId) : null);

function selectPendingRound() {
  if (!editor.pendingSelectId || !roundsData) return false;
  if (!roundsData.rounds.some((round) => round.id === editor.pendingSelectId)) return false;
  const id = editor.pendingSelectId;
  editor.pendingSelectId = null;
  loadRound(id);
  return true;
}

function formData() {
  return {
    name: els.cfgName.value.trim(),
    targetTerm: els.cfgTarget.value.trim(),
    bonusHintText: els.cfgBonus.value.trim(),
    hints: editor.rows.map((row, index) => ({
      uid: currentRound() ? currentRound().hints[index].uid : null,
      title: row.title.value.trim(),
      text: row.text.value.trim(),
      cost: row.cost.value === '' ? NaN : Number(row.cost.value)
    }))
  };
}

// Vor dem Verlassen der Seite warnen, wenn im Editor etwas ungespeichert ist.
window.addEventListener('beforeunload', (event) => {
  if (els.configModal && !els.configModal.hidden && isDirty()) event.preventDefault();
});

const isDirty = () => editor.baseline !== null && JSON.stringify(formData()) !== editor.baseline;

function updateDirty() {
  if (els.dirty) els.dirty.hidden = !isDirty();
}

function renderSetSelect() {
  els.setSelect.replaceChildren(...roundsData.rounds.map((round, index) => h('option', {
    value: round.id,
    text: `${index + 1}. ${round.label}${round.id === roundsData.activeRoundId ? '  · läuft gerade' : ''}`
  })));
  els.setSelect.value = editor.roundId;
}

function loadRound(roundId) {
  const round = roundsData.rounds.find((entry) => entry.id === roundId) || roundsData.rounds[0];
  editor.roundId = round.id;
  editor.revision = round.revision;
  els.cfgName.value = round.name;
  els.cfgName.placeholder = `leer: Spieler sehen „Set ${roundsData.rounds.indexOf(round) + 1}“`;
  els.cfgTarget.value = round.targetTerm;
  els.cfgBonus.value = round.bonusHintText;
  round.hints.forEach((hint, index) => {
    const row = editor.rows[index];
    row.title.value = hint.title;
    row.text.value = hint.text;
    row.cost.value = hint.cost;
  });
  editor.baseline = JSON.stringify(formData());
  renderSetSelect();
  updateEditorMeta();
  updateDirty();
}

function updateEditorMeta() {
  const round = currentRound();
  if (!round) return;
  const isActive = round.id === roundsData.activeRoundId;
  els.activateConfig.hidden = isActive;
  els.saveConfig.textContent = isActive ? 'Speichern (sofort live)' : 'Speichern';
  els.deleteSet.disabled = isActive || roundsData.rounds.length <= 1;
  els.deleteSet.title = isActive ? 'Das laufende Set kann nicht gelöscht werden' : 'Dieses Set löschen';
  setText(els.setStatus, isActive
    ? 'Dieses Set läuft gerade. Gespeicherte Änderungen sehen alle sofort – vergebene Hinweise bleiben erhalten.'
    : 'Dieses Set läuft nicht. Änderungen wirken erst, wenn du es als Runde startest.');
  els.setStatus.dataset.active = String(isActive);
  refreshEditorPurchases();
}

// Zeigt im Editor an, welche Hinweise des laufenden Sets schon vergeben sind.
function refreshEditorPurchases() {
  if (!editor.rows || !roundsData || !state) return;
  const isActive = editor.roundId === roundsData.activeRoundId;
  editor.rows.forEach((row, index) => {
    const hint = state.tipit.hints[index];
    const owner = isActive && hint && hint.ownerName;
    row.owner.hidden = !owner;
    if (owner) setText(row.owner, `vergeben an ${owner}`);
  });
}

function openEditor(opener) {
  if (!roundsData) {
    toast('Sets werden noch geladen …', 'info');
    return;
  }
  editor.opener = opener;
  loadRound(roundsData.activeRoundId);
  els.configModal.hidden = false;
  els.setSelect.focus();
}

async function confirmDiscard() {
  if (!isDirty()) return true;
  const choice = await confirmDialog({
    title: 'Ungespeicherte Änderungen verwerfen?',
    message: 'Du hast Änderungen an diesem Set noch nicht gespeichert.',
    actions: [
      { id: 'discard', label: 'Verwerfen', variant: 'danger' },
      { id: 'save', label: 'Speichern', variant: 'primary' }
    ],
    cancelLabel: 'Weiter bearbeiten'
  });
  if (choice === 'save') return saveCurrentRound();
  return choice === 'discard';
}

async function closeEditor() {
  if (!(await confirmDiscard())) return;
  editor.baseline = null;
  els.configModal.hidden = true;
  if (editor.opener) editor.opener.focus();
}

async function saveCurrentRound() {
  const round = currentRound();
  if (!round) return false;
  const data = formData();
  const invalid = data.hints.findIndex((hint) => !Number.isInteger(hint.cost) || hint.cost < 0 || hint.cost > 99);
  if (invalid !== -1) {
    toast(`Hinweis ${invalid + 1}: Der Preis muss eine ganze Zahl von 0 bis 99 sein.`, 'error');
    editor.rows[invalid].cost.focus();
    return false;
  }
  if (!isDirty()) return true;

  const result = await request(socket, 'tipit:round-save', { roundId: round.id, revision: editor.revision, data });
  if (!result.ok) {
    if (result.code === 'conflict') {
      const choice = await confirmDialog({
        title: 'Set wurde zwischenzeitlich geändert',
        message: 'Jemand hat dieses Set an anderer Stelle gespeichert. Deine Änderungen würden diese überschreiben.',
        actions: [{ id: 'reload', label: 'Neuesten Stand laden', variant: 'primary' }],
        cancelLabel: 'Weiter bearbeiten'
      });
      if (choice === 'reload') loadRound(round.id);
    } else {
      report(result);
    }
    return false;
  }
  editor.revision = result.revision;
  editor.baseline = JSON.stringify(data);
  updateDirty();
  toast('Set gespeichert.', 'success');
  if (result.changedPurchased && result.changedPurchased.length) {
    const list = result.changedPurchased.map((entry) => `${entry.index} (${entry.owner})`).join(', ');
    toast(`Schon vergebene Hinweise geändert: ${list}. Die Besitzer sehen ab sofort den neuen Text.`, 'info', 7000);
  }
  return true;
}

async function activateCurrentRound() {
  const round = currentRound();
  if (!round) return;
  const choice = await confirmDialog({
    title: `„${round.label}“ als Runde starten?`,
    message: 'Das Set wird gespeichert und ersetzt die laufende Runde.',
    details: [
      `Alle Spieler starten mit ${state.rules.startCoins} Münzen, alle Hinweise sind frei.`,
      'Bonus und Tipps werden verdeckt, die Tipps geleert.',
      'Die TipIt-Punkte bleiben bestehen.'
    ],
    actions: [{ id: 'start', label: 'Runde starten', variant: 'primary' }]
  });
  if (choice !== 'start') return;
  if (!(await saveCurrentRound())) return;
  const result = await act('tipit:round-activate', round.id, `„${round.label}“ läuft jetzt.`);
  if (result.ok) {
    editor.baseline = null;
    els.configModal.hidden = true;
    if (editor.opener) editor.opener.focus();
  }
}

async function deleteCurrentRound() {
  const round = currentRound();
  if (!round) return;
  const choice = await confirmDialog({
    title: `„${round.label}“ löschen?`,
    message: 'Das Set wird dauerhaft gelöscht. Das lässt sich nicht rückgängig machen.',
    actions: [{ id: 'delete', label: 'Endgültig löschen', variant: 'danger' }]
  });
  if (choice !== 'delete') return;
  const result = await act('tipit:round-delete', round.id, 'Set gelöscht.');
  if (result.ok) {
    editor.baseline = null;
    editor.pendingSelectId = roundsData.activeRoundId;
  }
}

// ------------------------------------------------------------ Import
const importer = { text: null, opener: null };

function setupImport() {
  Object.assign(els, {
    importModal: $('#importModal'),
    importDrop: $('#importDrop'),
    importFile: $('#importFile'),
    importFileName: $('#importFileName'),
    importResult: $('#importResult'),
    applyImport: $('#applyImportBtn')
  });
  const close = () => {
    els.importModal.hidden = true;
    if (importer.opener) importer.opener.focus();
  };
  els.openImport.addEventListener('click', () => {
    importer.opener = els.openImport;
    importer.text = null;
    els.importFile.value = '';
    setText(els.importFileName, '.txt-Datei');
    els.importResult.hidden = true;
    els.applyImport.disabled = true;
    setText(els.applyImport, 'Übernehmen');
    els.importModal.hidden = false;
    els.importFile.focus();
  });
  $('#closeImportBtn').addEventListener('click', close);
  $('#cancelImportBtn').addEventListener('click', close);
  setupModal(els.importModal, close);

  els.importFile.addEventListener('change', () => {
    if (els.importFile.files[0]) readImportFile(els.importFile.files[0]);
  });
  acceptFileDrop({
    enabled: () => !els.importModal.hidden,
    highlight: (on) => els.importDrop.classList.toggle('is-over', on),
    onFile: (file) => { if (file) readImportFile(file); }
  });

  els.applyImport.addEventListener('click', async () => {
    if (!importer.text) return;
    els.applyImport.disabled = true;
    const result = await act('tipit:import', { text: importer.text, apply: true });
    if (result.ok) {
      toast(`${plural(result.imported, 'Set', 'Sets')} übernommen. Du findest sie unter „Sets bearbeiten“.`, 'success', 5000);
      close();
    } else {
      els.applyImport.disabled = false;
    }
  });
}

async function readImportFile(file) {
  setText(els.importFileName, file.name);
  if (file.size > 256 * 1024) {
    showImportResult({ ok: false, error: 'Die Datei ist zu groß (höchstens 256 KB).' });
    return;
  }
  const text = await file.text();
  importer.text = text;
  const result = await request(socket, 'tipit:import', { text });
  showImportResult(result);
}

function showImportResult(result) {
  els.importResult.hidden = false;
  if (!result.ok) {
    importer.text = null;
    els.applyImport.disabled = true;
    els.importResult.replaceChildren(h('li', {}, h('span', { class: 'err', text: '✕' }), h('span', { text: result.error || 'Die Datei konnte nicht geprüft werden.' })));
    return;
  }
  const items = [
    ...result.sets.map((set) => h('li', {}, h('span', { class: 'ok', text: '✓', 'aria-label': 'in Ordnung' }),
      h('span', {}, set.targetTerm, set.name ? h('small', { text: ` – Name: ${set.name}` }) : null))),
    ...result.errors.map((error) => h('li', {}, h('span', { class: 'err', text: '✕', 'aria-label': 'Fehler' }),
      h('span', { text: `${error.set ? `${error.set} – ` : ''}${error.line ? `Zeile ${error.line}: ` : ''}${error.message}` })))
  ];
  els.importResult.replaceChildren(...items);
  const count = result.sets.length;
  els.applyImport.disabled = count === 0 || count > result.free;
  setText(els.applyImport, count ? `${plural(count, 'Set', 'Sets')} übernehmen` : 'Übernehmen');
  if (count > result.free) toast(`Es ist nur noch Platz für ${plural(result.free, 'Set', 'Sets')}.`, 'error', 5000);
}
