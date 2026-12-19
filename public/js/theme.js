// Hell/Dunkel. Läuft absichtlich als normales Skript im <head>, vor dem CSS:
// So steht die richtige Farbe fest, bevor das erste Bild gezeichnet wird.
// Ohne eigene Wahl gilt die Geräteeinstellung. Gespeichert wird nur eine Wahl,
// die davon abweicht – wer zurückwechselt, folgt also wieder dem Gerät.
(() => {
  const KEY = 'bzzr.theme';
  const PAPER = { light: '#E2E0DA', dark: '#232220' };
  const root = document.documentElement;
  const device = window.matchMedia('(prefers-color-scheme: dark)');
  const deviceTheme = () => (device.matches ? 'dark' : 'light');

  function saved() {
    try {
      const value = localStorage.getItem(KEY);
      return value === 'light' || value === 'dark' ? value : null;
    } catch { return null; }
  }

  function apply(theme) {
    root.dataset.theme = theme;
    for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.content = PAPER[theme];
    const label = theme === 'dark' ? 'Zum hellen Design wechseln' : 'Zum dunklen Design wechseln';
    for (const button of document.querySelectorAll('[data-theme-toggle]')) {
      button.setAttribute('aria-label', label);
      button.title = label;
    }
  }

  const refresh = () => apply(saved() || deviceTheme());

  // Ankunft per Flug von der Buzzer-Seite: TipIt bleibt unsichtbar, bis es sich per Glitch aufbaut
  try {
    const arrived = Number(sessionStorage.getItem('bzzr.arrive'));
    if (location.pathname === '/tipit.html' && Date.now() - arrived < 10000) root.classList.add('arriving');
  } catch { /* gesperrter Speicher: normal anzeigen */ }

  refresh();
  document.addEventListener('DOMContentLoaded', refresh);
  device.addEventListener('change', refresh);
  // Andere offene BZZR-Tabs wechseln mit
  window.addEventListener('storage', (event) => { if (event.key === KEY || event.key === null) refresh(); });

  document.addEventListener('click', (event) => {
    if (!event.target.closest('[data-theme-toggle]')) return;
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    try {
      if (next === deviceTheme()) localStorage.removeItem(KEY);
      else localStorage.setItem(KEY, next);
    } catch { /* gesperrter Speicher: Wahl gilt dann nur für diese Seite */ }
    apply(next);
  });
})();
