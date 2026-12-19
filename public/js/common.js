// Gemeinsame Bausteine für alle BZZR-Seiten.
// Wichtig: Nutzertexte werden ausschließlich über textContent gesetzt (kein innerHTML).

// ------------------------------------------------------------------ DOM
/**
 * Erzeugt ein Element. attrs: class, text, dataset, style, on*, aria-*, sonstige Attribute.
 */
export function h(tag, attrs = {}, ...children) {
  const element = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') element.className = value;
    else if (key === 'text') element.textContent = value;
    else if (key === 'dataset') Object.assign(element.dataset, value);
    else if (key === 'style') Object.assign(element.style, value);
    else if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2), value);
    else if (key in element && typeof value !== 'string') element[key] = value;
    else element.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat()) {
    if (child === null || child === undefined || child === false) continue;
    element.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return element;
}

export const $ = (selector, root = document) => root.querySelector(selector);

export function setText(element, text) {
  const value = text ?? '';
  if (element && element.textContent !== String(value)) element.textContent = value;
}

// --------------------------------------------------------- Bewegung
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const MOTION = {
  // Stempel fällt aufs Papier (Drehung muss zu .stamp im CSS passen)
  stamp: [[{ opacity: 0, transform: 'rotate(-3deg) scale(1.5)' }, { opacity: 1, transform: 'rotate(-9deg) scale(1)' }], 220],
  pop: [[{ opacity: 0, transform: 'scale(0.94)' }, { opacity: 1, transform: 'none' }], 200],
  rise: [[{ opacity: 0, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }], 200],
  tick: [[{ opacity: 0, transform: 'translateY(-35%)' }, { opacity: 1, transform: 'none' }], 180],
  star: [[{ transform: 'rotate(-72deg) scale(0.7)' }, { transform: 'none' }], 280]
};

/** Kurze Bewegung, nur transform/opacity. Ohne Wirkung bei "Bewegung reduzieren". */
export function animate(element, name) {
  if (!element || !element.animate || reducedMotion.matches) return;
  const [frames, duration] = MOTION[name];
  element.animate(frames, { duration, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
}

/** Setzt eine Zahl und lässt sie kurz umspringen – aber nie beim ersten Anzeigen. */
export function setNumber(element, value) {
  const next = String(value);
  if (element.textContent === next) return;
  const known = element.dataset.ready === 'true';
  element.textContent = next;
  element.dataset.ready = 'true';
  if (known) animate(element, 'tick');
}

// ------------------------------------------------------------- Storage
export const storage = {
  get(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  },
  set(key, value) {
    try { localStorage.setItem(key, String(value)); } catch { /* voller oder gesperrter Speicher ist unkritisch */ }
  },
  remove(key) {
    try { localStorage.removeItem(key); } catch { /* ignorieren */ }
  }
};

// --------------------------------------------------------------- Socket
export function connect() {
  // eslint-disable-next-line no-undef
  return io({ transports: ['websocket', 'polling'] });
}

/** Sendet ein Ereignis und wartet auf die Antwort des Servers. */
export function request(socket, event, payload, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (!socket.connected) {
      resolve({ ok: false, error: 'Keine Verbindung zum Server.' });
      return;
    }
    const args = payload === undefined ? [] : [payload];
    socket.timeout(timeoutMs).emit(event, ...args, (error, response) => {
      if (error) resolve({ ok: false, error: 'Der Server antwortet nicht. Bitte erneut versuchen.' });
      else resolve(response || { ok: true });
    });
  });
}

/** Zeigt den Verbindungsstatus in einem Element an und meldet Änderungen. */
export function trackConnection(socket, element, onChange = () => {}) {
  const update = (state) => {
    if (element) {
      element.dataset.state = state;
      const dot = element.querySelector('.online-dot');
      const label = element.querySelector('[data-label]');
      if (dot) dot.dataset.online = String(state === 'online');
      if (label) {
        label.textContent = state === 'online' ? 'Verbunden' : state === 'connecting' ? 'Verbinde …' : 'Verbindung getrennt – verbinde neu …';
      }
    }
    onChange(state);
  };
  update(socket.connected ? 'online' : 'connecting');
  socket.on('connect', () => update('online'));
  socket.on('disconnect', () => update('offline'));
  socket.io.on('reconnect_attempt', () => update('offline'));
}

export function throttle(fn, wait) {
  let timer = null;
  let lastArgs = null;
  let lastCall = 0;
  const invoke = () => {
    lastCall = Date.now();
    timer = null;
    fn(...lastArgs);
  };
  const throttled = (...args) => {
    lastArgs = args;
    const remaining = wait - (Date.now() - lastCall);
    if (remaining <= 0) invoke();
    else if (!timer) timer = setTimeout(invoke, remaining);
  };
  throttled.flush = () => { if (timer) { clearTimeout(timer); invoke(); } };
  return throttled;
}

// ---------------------------------------------------------------- Toasts
let toastRegion = null;
export function toast(message, type = 'info', duration = 3800) {
  if (!message) return;
  if (!toastRegion) {
    toastRegion = h('div', { class: 'toast-region', role: 'status', 'aria-live': 'polite' });
    document.body.append(toastRegion);
  }
  const icon = type === 'success' ? '✅' : type === 'error' ? '⚠️' : 'ℹ️';
  const item = h('div', { class: 'toast', dataset: { type } }, h('span', { 'aria-hidden': 'true', text: icon }), h('span', { text: message }));
  toastRegion.append(item);
  while (toastRegion.children.length > 4) toastRegion.firstElementChild.remove();
  setTimeout(() => {
    if (!item.animate || reducedMotion.matches) item.remove();
    else item.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 160, easing: 'ease-out', fill: 'forwards' }).finished.finally(() => item.remove());
  }, duration);
}

/** Zeigt das Ergebnis einer Serveraktion als Toast an. */
export function report(result, successMessage) {
  if (!result || !result.ok) toast(result && result.error ? result.error : 'Aktion fehlgeschlagen.', 'error', 5000);
  else if (result.message || successMessage) toast(result.message || successMessage, 'success');
  return Boolean(result && result.ok);
}

// ------------------------------------------------------- Fokusführung
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function trapFocus(container, event) {
  if (event.key !== 'Tab') return;
  const items = [...container.querySelectorAll(FOCUSABLE)].filter((el) => el.offsetParent !== null);
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Barrierearmer Bestätigungsdialog.
 * actions: [{ id, label, variant: 'primary'|'danger'|'secondary' }]
 * Liefert die id der gewählten Aktion oder null (Abbrechen/Escape).
 */
export function confirmDialog({ title, message, details = [], actions, cancelLabel = 'Abbrechen' }) {
  return new Promise((resolve) => {
    const previousFocus = document.activeElement;
    const titleId = `dlg-${Math.random().toString(36).slice(2)}`;
    const close = (value) => {
      backdrop.remove();
      document.removeEventListener('keydown', onKey, true);
      if (previousFocus && previousFocus.focus) previousFocus.focus();
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        close(null);
      } else trapFocus(dialog, event);
    };

    const buttons = [
      h('button', { type: 'button', class: 'btn btn-secondary', text: cancelLabel, onclick: () => close(null) }),
      ...actions.map((action) => h('button', {
        type: 'button',
        class: `btn btn-${action.variant || 'primary'}`,
        text: action.label,
        onclick: () => close(action.id)
      }))
    ];
    const dialog = h('div', { class: 'dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': titleId },
      h('div', { class: 'dialog-header' }, h('h2', { id: titleId, text: title })),
      h('div', { class: 'dialog-body' },
        h('p', { text: message }),
        details.length ? h('ul', {}, details.map((line) => h('li', { text: line }))) : null
      ),
      h('div', { class: 'dialog-footer' }, buttons)
    );
    const backdrop = h('div', { class: 'dialog-backdrop', onmousedown: (event) => { if (event.target === backdrop) close(null); } }, dialog);
    document.body.append(backdrop);
    document.addEventListener('keydown', onKey, true);
    buttons[buttons.length - 1].focus();
  });
}

// ------------------------------------------------------------ Lautstärke
/**
 * Verbindet die Lautstärkeregler mit Audio-Elementen und speichert die Werte.
 * game: Spielsounds (Buzzer, richtig, falsch) – liveAudio: Live-Stream.
 */
export function setupVolume({ gameSlider, liveSlider, buzzer, correct, wrong, liveAudio }) {
  const applyGame = () => {
    const volume = Number(gameSlider.value);
    if (buzzer) buzzer.volume = volume;
    if (correct) correct.volume = volume * 0.6;
    if (wrong) wrong.volume = volume * 0.6;
    storage.set('gameVolume', volume);
  };
  const applyLive = () => {
    const volume = Number(liveSlider.value);
    if (liveAudio) liveAudio.volume = volume;
    storage.set('liveVolume', volume);
  };
  const savedGame = storage.get('gameVolume');
  const savedLive = storage.get('liveVolume');
  if (savedGame !== null && !Number.isNaN(Number(savedGame))) gameSlider.value = savedGame;
  if (savedLive !== null && !Number.isNaN(Number(savedLive))) liveSlider.value = savedLive;
  gameSlider.addEventListener('input', applyGame);
  liveSlider.addEventListener('input', applyLive);
  applyGame();
  applyLive();
}

export function play(audio) {
  if (!audio) return;
  try {
    audio.currentTime = 0;
    const result = audio.play();
    if (result && result.catch) result.catch(() => {});
  } catch { /* Autoplay blockiert – unkritisch */ }
}

const FLASH = {
  buzz: { color: 'var(--yellow)', from: 0.45, duration: 450 },
  correct: { color: 'var(--green)', from: 0.35, duration: 700 },
  wrong: { color: 'var(--red)', from: 0.35, duration: 700 }
};
let flashEl = null;

function ensureFlash() {
  if (flashEl) return;
  flashEl = h('div', { class: 'flash', 'aria-hidden': 'true' });
  document.body.append(flashEl);
}

/**
 * Spielt Blitz und Einblendung einmal praktisch unsichtbar ab. Die Grafikkarte
 * übersetzt beim ersten Mal ihre Zeichenprogramme (rund 100 ms) – das soll beim
 * Laden passieren und nicht mitten im ersten Buzzern.
 */
export function warmUpEffects(...elements) {
  ensureFlash();
  if (reducedMotion.matches) return;
  flashEl.style.background = 'var(--yellow)';
  // Auf einen Punkt geschrumpft: Je nach Grafikkarte und Bildschirm färbte selbst
  // diese fast durchsichtige Fläche das ganze Bild kurz ein.
  flashEl.animate([
    { opacity: 0.004, transform: 'scale(0.001)' },
    { opacity: 0.004, transform: 'scale(0.001)' }
  ], 300);
  for (const element of elements) {
    element.animate([
      { opacity: 0.004, transform: 'translate(-6%, -6%) scale(0.8)' },
      { opacity: 0.004, transform: 'translate(-6%, -6%) scale(1)' }
    ], 300);
  }
}

export function flash(type) {
  ensureFlash();
  if (reducedMotion.matches) return;
  const { color, from, duration } = FLASH[type];
  for (const running of flashEl.getAnimations()) running.cancel();
  flashEl.style.background = color;
  flashEl.animate([{ opacity: from }, { opacity: 0 }], { duration, easing: 'ease-out' });
}

// ------------------------------------------------------- Spielersitzung
const TOKEN_KEY = 'bzzr.playerToken';
const NAME_KEY = 'playerName';

/**
 * Verwaltet Beitritt und automatische Wiederaufnahme eines Spielers – auch
 * beim Wechsel zwischen Buzzer- und TipIt-Seite oder nach Verbindungsabbrüchen.
 */
export function createPlayerSession(socket, { onJoined, onSignedOut }) {
  let playerId = null;

  async function resume() {
    const token = storage.get(TOKEN_KEY);
    if (!token) {
      playerId = null;
      onSignedOut(null);
      return;
    }
    const result = await request(socket, 'player:resume', { token });
    if (result.ok) {
      playerId = result.playerId;
      onJoined(result);
    } else {
      // Unbekannte Sitzung: Token verwerfen. Andere Fehler (z. B. Zeitüberschreitung):
      // Token behalten, beim nächsten Verbindungsaufbau wird es erneut versucht.
      if (result.code === 'unknown') storage.remove(TOKEN_KEY);
      playerId = null;
      onSignedOut(result.error);
    }
  }

  socket.on('connect', resume);
  socket.on('player:removed', ({ message }) => {
    storage.remove(TOKEN_KEY);
    playerId = null;
    onSignedOut(message);
  });

  return {
    get playerId() { return playerId; },
    savedName: () => storage.get(NAME_KEY) || '',
    async join(name) {
      const result = await request(socket, 'player:join', { name });
      if (result.ok) {
        storage.set(TOKEN_KEY, result.token);
        storage.set(NAME_KEY, result.name);
        playerId = result.playerId;
        onJoined(result);
      }
      return result;
    },
    async leave() {
      const result = await request(socket, 'player:leave');
      storage.remove(TOKEN_KEY);
      playerId = null;
      onSignedOut(null);
      return result;
    }
  };
}


/**
 * Dateien per Drag & Drop annehmen. Die ganze Seite ist Ablagefläche, damit der
 * Browser eine knapp daneben losgelassene Datei nicht einfach öffnet.
 * highlight(true/false) schaltet die Markierung, onFile(datei) bekommt die Datei
 * (undefined, wenn nur ein Link gezogen wurde), enabled() sagt, ob gerade angenommen wird.
 */
export function acceptFileDrop({ highlight, onFile, enabled = () => true }) {
  let leaveTimer = 0;
  let active = false;
  const setActive = (on) => {
    clearTimeout(leaveTimer);
    if (on !== active) highlight(on);
    active = on;
  };
  // Dateien und aus Webseiten gezogene Bilder/Links; Text und TipIt-Karten bleiben unberührt
  const concerns = (event) => {
    const types = event.dataTransfer ? [...event.dataTransfer.types] : [];
    return types.includes('Files') || types.includes('text/uri-list');
  };
  for (const type of ['dragenter', 'dragover']) {
    window.addEventListener(type, (event) => {
      if (!concerns(event)) return;
      event.preventDefault();
      const ready = enabled();
      event.dataTransfer.dropEffect = ready ? 'copy' : 'none';
      setActive(ready);
    });
  }
  // dragleave kommt auch beim Wechsel zwischen Elementen. Erst wenn danach kein
  // dragover mehr folgt, hat die Datei die Seite wirklich verlassen.
  window.addEventListener('dragleave', () => {
    clearTimeout(leaveTimer);
    leaveTimer = setTimeout(() => setActive(false), 200);
  });
  window.addEventListener('drop', (event) => {
    if (!concerns(event)) return;
    event.preventDefault();
    setActive(false);
    if (enabled()) onFile(event.dataTransfer.files[0]);
  });
}
