// Glitch-Auftritt und -Abgang in waagerechten Streifen.
//
// Auftritt: Das Element baut sich von oben nach unten auf. Neue Streifen blitzen
// kurz als Farbfläche auf, sitzen dann seitlich versetzt wie ein verrutschter
// Siebdruck und rasten schließlich ein.
// Abgang: Das Element zerfällt in Streifen, die abwechselnd nach links und rechts
// immer schneller auseinandergleiten und in zufälliger Reihenfolge wegbrechen.
//
// Jeder Streifen erscheint bzw. verschwindet nur einmal – die ganze Fläche flackert
// nie, damit der große Buzzer für lichtempfindliche Menschen kein Blitzlicht wird.
// Technik (versetzte clip-path-Streifen) nach codrops/CSSGlitchEffect.

const STEP = 42; // Millisekunden je Bildschritt: bewusst ruckartig
const HIDDEN = 'polygon(0 0, 0 0, 0 0)';
const BLEED = 8; // Prozent Rand, damit Schatten und versetzte Druckplatte mitkommen

const random = (min, max) => min + Math.random() * (max - min);

/** Teilt die Höhe in unregelmäßige Streifen: [{ top, bottom }] in Prozent. */
function cutStrips(count) {
  const weights = Array.from({ length: count }, () => random(0.35, 1.8));
  const sum = weights.reduce((a, b) => a + b, 0);
  let y = -BLEED;
  return weights.map((weight) => {
    const top = y;
    y += (weight / sum) * (100 + 2 * BLEED);
    return { top, bottom: y };
  });
}

/** Ein einziges Polygon, das genau diese Streifen zeigt. */
function clip(strips) {
  if (!strips.length) return HIDDEN;
  const left = `${-BLEED}%`;
  const right = `${100 + BLEED}%`;
  return `polygon(${strips.map(({ top, bottom }) => {
    const [a, b] = [`${top.toFixed(2)}%`, `${bottom.toFixed(2)}%`];
    return `${left} ${a}, ${right} ${a}, ${right} ${b}, ${left} ${b}, ${left} ${a}`;
  }).join(', ')})`;
}

/** Auftritt: welche Streifen jede Ebene in welchem Schritt zeigt. */
function planIn({ duration, strips: count, shift }) {
  const steps = Math.round(duration / STEP);
  const strips = cutStrips(count).map((strip, index) => ({
    ...strip,
    start: Math.max(1, Math.round((index / count) * steps * 0.55 + random(0, steps * 0.2))),
    torn: Math.round(random(1, 3.4)), // Schritte, bis der Streifen einrastet
    side: Math.random() < 0.5 ? 'left' : 'right',
    plate: ['plateA', 'plateB', null][Math.floor(random(0, 3))]
  }));
  const late = Math.floor(random(count * 0.3, count * 0.8)); // ein Streifen zuckt am Ende noch einmal

  const frames = { base: [], left: [], right: [], plateA: [], plateB: [] };
  for (let step = 0; step <= steps; step += 1) {
    const shown = { base: [], left: [], right: [], plateA: [], plateB: [] };
    strips.forEach((strip, index) => {
      const age = step - strip.start;
      if (step === steps) shown.base.push(strip);
      else if (age === -1 && strip.plate) shown[strip.plate].push(strip);
      else if (age < 0) return;
      else if (age < strip.torn || (index === late && step === steps - 2)) shown[strip.side].push(strip);
      else shown.base.push(strip);
    });
    const reach = shift * (1 - 0.75 * (step / steps));
    const x = { base: 0, left: -reach * random(0.5, 1), right: reach * random(0.5, 1), plateA: -reach * 0.6, plateB: reach * 0.6 };
    for (const name of Object.keys(frames)) {
      frames[name].push({
        offset: step / steps,
        easing: 'step-end',
        clipPath: name === 'base' && step === steps ? 'none' : clip(shown[name]),
        transform: name === 'base' ? 'none' : `translateX(${x[name].toFixed(1)}px)`
      });
    }
  }
  return { frames, duration: steps * STEP };
}

/** Abgang: alle Streifen gleiten auseinander und brechen nacheinander weg. */
function planOut({ duration, strips: count, shift }) {
  const steps = Math.round(duration / STEP);
  const strips = cutStrips(count).map((strip, index) => ({
    ...strip,
    end: Math.round(random(0.3, 1) * (steps - 1)), // ab diesem Schritt ist der Streifen weg
    side: index % 2 ? 'left' : 'right',
    plate: Math.random() < 0.4 ? (index % 2 ? 'plateA' : 'plateB') : null
  }));

  const frames = { base: [], left: [], right: [], plateA: [], plateB: [] };
  for (let step = 0; step <= steps; step += 1) {
    const shown = { base: [], left: [], right: [], plateA: [], plateB: [] };
    for (const strip of strips) {
      if (step === 0) shown.base.push(strip);
      else if (step < strip.end) shown[strip.side].push(strip);
      else if (step === strip.end && strip.plate) shown[strip.plate].push(strip);
    }
    const reach = 1.8 * shift * (step / steps) ** 1.6; // erst langsam, dann schnell
    const x = { base: 0, left: -reach, right: reach, plateA: -reach * 1.3, plateB: reach * 1.3 };
    for (const name of Object.keys(frames)) {
      frames[name].push({
        offset: step / steps,
        easing: 'step-end',
        clipPath: name === 'base' && step === 0 ? 'none' : clip(shown[name]),
        transform: name === 'base' ? 'none' : `translateX(${x[name].toFixed(1)}px)`
      });
    }
  }
  return { frames, duration: steps * STEP };
}

/** Legt eine Ebene deckungsgleich über das Element. */
function place(layer, el) {
  layer.setAttribute('aria-hidden', 'true');
  layer.inert = true;
  Object.assign(layer.style, {
    position: 'absolute',
    left: `${el.offsetLeft}px`,
    top: `${el.offsetTop}px`,
    right: 'auto',
    bottom: 'auto',
    width: `${el.offsetWidth}px`,
    height: `${el.offsetHeight}px`,
    margin: '0',
    pointerEvents: 'none'
  });
  el.after(layer);
}

function copyOf(el) {
  const copy = el.cloneNode(true);
  for (const node of [copy, ...copy.querySelectorAll('[id]')]) node.removeAttribute('id');
  const inputs = el.querySelectorAll('input');
  copy.querySelectorAll('input').forEach((input, i) => {
    input.value = inputs[i].value;
    input.removeAttribute('name');
  });
  return copy;
}

/** Kopien und Farbflächen über el legen und mit der Hauptanimation gleichschalten. */
function addLayers(el, frames, plates, timing, currentTime) {
  const layers = [[copyOf(el), 'left'], [copyOf(el), 'right'], [plateOf(el, plates[0]), 'plateA'], [plateOf(el, plates[1]), 'plateB']];
  for (const [layer, name] of layers) {
    place(layer, el);
    layer.animate(frames[name], { ...timing, fill: 'both' }).currentTime = currentTime;
  }
  return layers.map(([layer]) => layer);
}

function plateOf(el, color) {
  const plate = document.createElement('div');
  const { zIndex, borderRadius } = getComputedStyle(el);
  Object.assign(plate.style, { zIndex, borderRadius, background: color });
  return plate;
}

/**
 * Lässt el nach delay Millisekunden per Glitch erscheinen; bis dahin ist es unsichtbar.
 * Liefert { start, cancel }: start() bei Ablauf von delay aufrufen (legt die Kopien
 * erst dann an, damit sie den aktuellen Inhalt zeigen), cancel() räumt alles weg.
 */
export function glitchIn(el, { delay, duration, strips, shift, plates }) {
  const { frames, duration: length } = planIn({ duration, strips, shift });
  const main = el.animate(frames.base, { delay, duration: length, fill: 'backwards' });
  const layers = [];
  const clear = () => layers.splice(0).forEach((layer) => layer.remove());
  main.onfinish = clear;
  return {
    start() {
      if (main.playState !== 'running' || !el.getClientRects().length) return;
      layers.push(...addLayers(el, frames, plates, { delay, duration: length }, main.currentTime));
    },
    cancel() {
      main.cancel();
      clear();
    }
  };
}

/**
 * Lässt el sofort per Glitch verschwinden. Es bleibt danach unsichtbar, bis
 * cancel() aufgerufen wird – dann sollte el schon versteckt sein.
 */
export function glitchOut(el, { duration, strips, shift, plates }) {
  const { frames, duration: length } = planOut({ duration, strips, shift });
  const main = el.animate(frames.base, { duration: length, fill: 'forwards' });
  const layers = el.getClientRects().length ? addLayers(el, frames, plates, { duration: length }, 0) : [];
  const clear = () => layers.splice(0).forEach((layer) => layer.remove());
  main.onfinish = clear;
  return {
    cancel() {
      main.cancel();
      clear();
    }
  };
}

