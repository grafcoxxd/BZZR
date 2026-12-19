// Sternenhimmel auf dem Seitenhintergrund: feste Punkte, verschieden hell und verschieden weit weg.
// Im Stillstand wird er nur einmal gezeichnet. Beim Flug zu TipIt (dive.js) fliegt die Kamera durch
// genau diese Sterne: Aus den Punkten werden mit dem Tempo Streifen und beim Bremsen wieder Punkte.

// ---------------------------------------------------------------- Einstellungen
const STARS = 2000; // Anzahl der Sterne auf einem Bildschirm mit 1440 × 850 Pixeln (größere zeigen mehr, kleinere weniger): 0 = keine, 100 = wenige, 260 = normal, 600 = sehr viele
const STAR_SIZE = 0.8; // Größe der Sterne: 0.7 = feiner, 1 = normal, 1.5 = gröber
const STAR_LIGHT = 0.8; // Helligkeit im dunklen Design: 0.4 = zurückhaltend, 0.8 = normal, 1 = kräftig
const STAR_INK = 0.8; // Deckkraft im hellen Design (dort sind es dunkle Punkte): 0.2 = kaum zu sehen, 0.5 = normal, 1 = kräftig
const STAR_MIX = 8; // Verteilung der Helligkeit: 1 = gleich viele helle wie schwache, 4 = viele schwache und wenige helle (natürlich), 8 = fast nur schwache
const STAR_NEAR = 0.33; // Anteil naher Sterne: Nur sie werden im Flug zu langen Streifen, ferne bewegen sich kaum. 0.2 = ruhig, 0.4 = normal, 0.8 = sehr viele Streifen
const STREAK_DIM = 0.28; // wie viel schwächer ein Stern leuchtet, wenn er zum Streifen wird (sein Licht verteilt sich): 0 = gar nicht, 0.35 = etwas, 1 = wie in echt, lange Streifen sind dann kaum noch zu sehen

// ---------------------------------------------------------------- Technik (normalerweise nicht ändern)
const TINTS = ['', '#CBD8FF', '#FFE2B5']; // Farben im dunklen Design: Schriftfarbe, bläulich, gelblich
const GLOW = 0.7; // ab dieser Helligkeit bekommt ein Stern einen schwachen Schein

/** Eigenschaften eines Sterns: Helligkeit (0–1), Größe in Pixeln, Farbe. */
export function starLook() {
  const light = 0.14 + 0.86 * Math.random() ** STAR_MIX;
  return { light, size: STAR_SIZE * (0.9 + 1.2 * light * light + 0.3 * Math.random()), tint: Math.random() < 0.7 ? 0 : 1 + Math.floor(Math.random() * 2) };
}

export function createStars() {
  const canvas = document.createElement('canvas');
  canvas.className = 'stars';
  canvas.setAttribute('aria-hidden', 'true');
  document.documentElement.classList.add('has-stars');
  document.body.prepend(canvas);
  const context = canvas.getContext('2d');

  // Feste Lage in Pixeln ab der linken oberen Ecke: Ändert sich das Fenster (auf dem Handy schon
  // durch die Adressleiste), bleibt jeder Stern, wo er ist. Der Himmel reicht über die Ränder
  // hinaus, weil der Kameraschwenk im Flug auch Sterne von dort ins Bild holt.
  const side = Math.max(window.screen.width, window.screen.height, window.innerWidth, window.innerHeight, 1600);
  const total = Math.round((STARS * (2 * side) ** 2) / (1440 * 850));
  const stars = Array.from({ length: total }, () => ({
    x: side * (2 * Math.random() - 0.5),
    y: side * (2 * Math.random() - 0.5),
    // Entfernung (Buzzer = 1)
    d: Math.random() < STAR_NEAR ? 0.25 + 2.5 * Math.random() : 2.75 * 12 ** Math.random(),
    ...starLook()
  })).sort((a, b) => a.tint - b.tint);

  let ratio = 1;
  let colors = [];
  let strength = 1;
  let held = false;

  /** Leert die Fläche vor dem Zeichnen. */
  function begin() {
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.lineCap = 'round';
  }

  /** Zeichnet einen Stern vom Punkt from bis to (gleich = Punkt, sonst Streifen). */
  function paint(star, from, to, light = star.light, size = star.size) {
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    const alpha = Math.min(1, light * strength) * (size / (size + length)) ** STREAK_DIM;
    if (alpha < 0.01) return;
    const color = colors[star.tint];
    if (context.strokeStyle !== color) context.strokeStyle = color;
    context.beginPath();
    context.moveTo(from.x, from.y);
    context.lineTo(to.x + 0.01, to.y); // ganz ohne Länge zeichnete der Browser nichts
    if (star.light > GLOW) {
      context.globalAlpha = alpha * 0.16;
      context.lineWidth = size * 3.2;
      context.stroke();
    }
    context.globalAlpha = alpha;
    context.lineWidth = size;
    context.stroke();
  }

  function draw() {
    if (held) return;
    const width = window.innerWidth;
    const height = window.innerHeight;
    ratio = Math.min(2, window.devicePixelRatio || 1);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    Object.assign(canvas.style, { width: `${width}px`, height: `${height}px` });
    const ink = getComputedStyle(document.documentElement).getPropertyValue('--ink').trim().toLowerCase();
    const dark = document.documentElement.dataset.theme === 'dark';
    colors = TINTS.map((tint) => (dark && tint ? tint.toLowerCase() : ink));
    strength = dark ? STAR_LIGHT : STAR_INK;
    begin();
    for (const star of stars) if (star.x > -5 && star.x < width + 5 && star.y > -5 && star.y < height + 5) paint(star, star, star);
  }

  draw();
  window.addEventListener('resize', draw);
  new MutationObserver(draw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  return {
    stars,
    begin,
    paint,
    /** Beim Flug zeichnet dive.js; danach steht der Himmel wieder wie vorher. */
    hold(value) {
      held = value;
      draw();
    }
  };
}
