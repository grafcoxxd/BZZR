// Moderator-Anmeldung
import { createOrbits } from './orbits.js';

createOrbits().anchor(document.getElementById('loginView'));

const form = document.getElementById('loginForm');
const input = document.getElementById('passwordInput');
const button = document.getElementById('loginBtn');
const errorEl = document.getElementById('loginError');

// Nur interne Ziele zulassen (kein Open Redirect).
function nextTarget() {
  const next = new URLSearchParams(window.location.search).get('next') || '/moderator.html';
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : '/moderator.html';
}

fetch('/api/mod/session', { credentials: 'same-origin' })
  .then((response) => response.json())
  .then((data) => { if (data.authenticated) window.location.replace(nextTarget()); })
  .catch(() => {});

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorEl.textContent = '';
  if (!input.value) {
    errorEl.textContent = 'Bitte gib das Passwort ein.';
    input.focus();
    return;
  }
  button.disabled = true;
  button.textContent = 'Prüfe …';
  try {
    const response = await fetch('/api/mod/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: input.value })
    });
    const data = await response.json().catch(() => ({}));
    if (response.ok && data.ok) {
      window.location.replace(nextTarget());
      return;
    }
    errorEl.textContent = data.error || 'Anmeldung fehlgeschlagen.';
    input.select();
  } catch {
    errorEl.textContent = 'Keine Verbindung zum Server.';
  } finally {
    button.disabled = false;
    button.textContent = 'Anmelden';
  }
});
