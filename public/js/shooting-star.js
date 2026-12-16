// Ab und zu eine Sternschnuppe: in langen, unregelmäßigen Abständen, an einer
// zufälligen Stelle und in eine zufällige Richtung. Das Element gibt es nur
// während des Flugs; bewegt werden nur transform und opacity.

const PAUSE = [30, 120]; // Sekunden zwischen zwei Sternschnuppen
const DISTANCE = [320, 560]; // Flugstrecke in Pixeln
const DURATION = [750, 1100]; // Millisekunden
const CLIMAX = 0.62; // Anteil des Flugs, bei dem sie am hellsten ist

const between = ([min, max]) => min + Math.random() * (max - min);

/**
 * Helligkeit im Lauf des Flugs: steigt erst langsam, dann immer schneller bis zum
 * Höhepunkt und fällt danach spiegelbildlich – erst schnell, dann immer langsamer.
 */
function brightness(t) {
  const nearness = t <= CLIMAX ? t / CLIMAX : (1 - t) / (1 - CLIMAX); // 0 = Anfang/Ende, 1 = Höhepunkt
  return (Math.exp(3.2 * nearness) - 1) / (Math.exp(3.2) - 1);
}

/** Stützpunkte, die der Helligkeit folgen; frame(helligkeit) liefert die Werte. */
function glowFrames(frame) {
  const frames = [];
  for (let i = 0; i <= 50; i += 1) frames.push({ offset: i / 50, ...frame(brightness(i / 50)) });
  return frames;
}

/** Zufälliger Punkt, an dem freier Hintergrund zu sehen ist (nicht hinter Karte oder Buzzer). */
function freeSpot() {
  let spot = null;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    spot = { x: Math.random() * window.innerWidth, y: Math.random() * window.innerHeight };
    const covering = document.elementFromPoint(spot.x, spot.y);
    if (!covering || !covering.closest('.sheet, .buzzer, .topbar')) break;
  }
  return spot;
}

function fly(layer) {
  const { x, y } = freeSpot(); // Mitte der Flugbahn
  const angle = Math.random() * 360;
  const distance = between(DISTANCE) * Math.min(1, Math.max(0.5, window.innerWidth / 1440));
  const at = (along) => `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${angle.toFixed(1)}deg) translateX(${(along * distance).toFixed(1)}px)`;

  const star = document.createElement('div');
  star.className = 'shooting-star';
  const tail = document.createElement('i');
  const flare = document.createElement('b');
  star.append(tail, flare);
  layer.append(star);

  const timing = { duration: between(DURATION), fill: 'both' };
  tail.animate(glowFrames((b) => ({ opacity: (b * 0.9).toFixed(3), transform: `scaleX(${(0.15 + 0.85 * b).toFixed(3)})` })), timing);
  // Das Leuchten am Kopf kommt erst kurz vor dem Höhepunkt richtig heraus
  flare.animate(glowFrames((b) => ({ opacity: (b ** 1.5).toFixed(3), transform: `scale(${(0.3 + 0.7 * b).toFixed(3)})` })), timing);
  const flight = star.animate([{ transform: at(-0.5) }, { transform: at(0.5) }], timing);
  flight.onfinish = () => star.remove();
  flight.oncancel = () => star.remove();
}

/** Lässt in layer gelegentlich Sternschnuppen fliegen, solange allowed() true liefert. */
export function startShootingStars(layer, allowed) {
  const next = () => setTimeout(() => {
    if (!document.hidden && !layer.hidden && allowed()) fly(layer);
    next();
  }, between(PAUSE) * 1000);
  next();
}
