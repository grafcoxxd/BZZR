// Flug in den Ringplaneten: Die Kamera fliegt durch das Planetensystem auf den
// kleinen schwarzen Ring zu und taucht mitten durch ihn hindurch. Am Ende füllt
// das Innere des Rings das ganze Bild – dann folgt die TipIt-Seite.
//
// Echte Perspektive: Jedes Teil hat eine Entfernung zur Kamera (Buzzer = 1, Mitte des
// Sonnensystems). Was auf seiner Umlaufbahn oben steht, ist weit hinten, was unten steht, weit
// vorne; Fragefenster, Kopfzeile und Hinweis sind direkt vor der Kamera. Die Kamera fliegt
// geradeaus auf den Ring zu und dreht sich dabei zu ihm. Halber Abstand = doppelt so groß:
// Fernes ändert sich kaum, Nahes immer schneller. Liegt etwas im Weg (zum Beispiel der Buzzer,
// wenn der Ring dahinter ist), macht die Kamera einen Bogen darum.

import { starLook } from './stars.js';

export const ARRIVE_KEY = 'bzzr.arrive';

// ---------------------------------------------------------------- Einstellungen
// Der Flug hat drei Phasen:
// 1. Start (START_TIME): Die Kamera beschleunigt aus dem Stand bis zum Reisetempo.
// 2. Flug (FLY_TIME): Reisetempo; in den letzten FLY_BRAKE ms bremst sie bis zum Schweben.
// 3. Landung (LAND_TIME): erst LAND_HOLD ms vor dem Ring schweben, dann immer schneller hinein.
// „Landebeginn“ ist also START_TIME + FLY_TIME nach dem Klick (FLY_TIME je nach FAR länger oder kürzer).
// Das Reisetempo rechnet das Programm selbst aus: Kürzere Zeiten = schnellerer Flug.

// Tempo der Kamera
const START_TIME = 1200; // ms: Dauer des Starts
const START_CURVE = 3; // wie das Tempo im Start steigt: 1 = gleichmäßig, 2 = erst langsam, dann schneller, 4 = lange fast stehen, dann kräftig (formt auch, wie Streifen, Unschärfe und Verzerrung anfangs zunehmen)
const FLY_TIME = 2500; // ms: Dauer des Flugs samt Bremsen, wenn der Ring seitlich neben dem Buzzer steht (sonst siehe FAR)
const FLY_BRAKE = 2000; // ms vor dem Landebeginn: ab hier bremst die Kamera (Teil von FLY_TIME, höchstens so lang; 0 = gar nicht)
const BRAKE_CURVE = 2 // wie die Kamera bremst, immer weich beginnend und weich ins Schweben auslaufend: 1 = gleichmäßig verteilt, 1.5 = früher langsam, gleitet länger aus, 2 = noch früher, sehr langes Ausgleiten, 0.7 = bleibt länger schnell, bremst kurz vor dem Schweben (formt auch, wie Streifen, Unschärfe und Verzerrung abnehmen)
const FAR = 2; // wie stark die Flugdauer davon abhängt, wo der Ring steht: 0 = immer gleich lang, 1 = ganz hinten etwa ein Viertel länger, ganz vorne etwa ein Viertel kürzer, 2 = etwa doppelt so viel Unterschied
const LAND_TIME = 1200; // ms: Dauer der Landung (Schweben und Sturz zusammen)
const LAND_HOLD = 600; // ms: so lange schwebt die Kamera zuerst vor dem Ring (Teil von LAND_TIME; der Rest ist der Sturz hinein)
const LAND_CURVE = 2; // wie der Sturz schneller wird: 1 = gleichmäßig, 2 = erst wenig, dann immer mehr, 4 = lange kaum, dann ganz plötzlich
const LAND_BOOST = 44; // wie viel schneller der Ring am Ende des Sturzes wächst als beim Schweben. Die Dauer bleibt gleich, also: höher = ruhigeres Schweben, heftigerer Sturz; 15 = deutliche Bewegung beim Schweben, 50 = ruhig, 80 = fast stehend

// Größe des Zielrings
const LAND_SIZE = 0.7; // Durchmesser des Rings bei Landebeginn im Verhältnis zur Bildhöhe: 0.2 = ein Fünftel, 0.5 = halbe Bildhöhe, 1 = so hoch wie das Bild
const RING_LATE = 8; // wie spät der Ring im Flug groß wird: 2 = früh, 5 = mittel, 8 = spät, 15 = sehr spät (ändert nur den Ring, nicht den Flug; ein höheres RING_SOFT zieht es wieder nach vorne)
const RING_SOFT = 5; // wie weich das Wachsen des Rings ins Schweben ausläuft: 1 = kurz, 2 = weich, 4 = sehr weich (wird dafür früher groß)

// Raum: Entfernungen, Schwenk und Umfliegen
const SYSTEM_SIZE = 1.5; // Größe des Sonnensystems im Verhältnis zu Planeten und Buzzer: 1 = Verhältnis bleibt im ganzen Flug wie auf der Seite. Höher = mehr Platz, aber nur, weil Planeten und Buzzer im Flug gegenüber ihren Bahnen kleiner werden (2 = bis halb so groß)
const SPACE = 3; // Stärke der Perspektive: wie viel weiter weg als der Buzzer der hinterste Punkt der äußersten Bahn ist. 1 = flach wie Papier, 2 = natürlich, 3 = tief; je höher, desto mehr werden die Bahnen nach hinten in die Länge gezogen. Für mehr Platz: SYSTEM_SIZE
const SPACING = 1; // wie weit der Weg zu Buzzer und Planeten wirkt: 1 = kurz, sie wachsen früh und gleichmäßig, 2 = weit, 3 = sehr weit, sie bleiben lange klein und ziehen dann schneller vorbei, 5 = extrem (Flugdauer, Ring und der Moment, in dem das UI vorbei ist, bleiben gleich)
const UI_NEAR = 0.35; // Entfernung von Fragefenster, Kopfzeile und Hinweis (Buzzer = 1): 0.01 = fliegt sehr früh vorbei, 0.02 = früh, 0.1 = deutlich später
const TURN_START = 0; // ms ab dem Klick: ab hier dreht sich die Kamera weich zum Ring, das ganze Bild wandert mit
const TURN_END = 0; // ms vor dem Landebeginn: hier ist die Drehung fertig und der Ring in der Bildmitte (größer = früher, 0 = genau bei Landebeginn)
const PASS_GAP = 0.1; // Abstand beim Umfliegen, im Verhältnis zur Größe des Hindernisses: 0.05 = ganz knapp vorbei, 0.18 = normal, 0.5 = großer Bogen

// Unschärfe
const BLUR = 12; // Unschärfe am Bildrand bei voller Stärke, in Pixeln: 0 = aus, 4 = leicht, 8 = deutlich, 16 = stark
const BLUR_CLEAR = 0.20; // klarer Bereich rund um den Ring, im Verhältnis zur halben Bilddiagonale: 0.1 = klein, 0.5 = nur der Rand wird unscharf
const BLUR_FULL = 2000; // ms ab dem Klick: hier erreicht die Unschärfe ihre volle Stärke (größer = später)
const BLUR_IN = 0.8; // wie sie bis BLUR_FULL stärker wird: 0.5 = lange schwach, dann schnell, 1 = weich, 2 = früher stark, 4 = sehr früh stark
const BLUR_FADE = 1500; // ms vor dem Landebeginn: ab hier wird die Unschärfe schwächer (größer = früher)
const BLUR_GONE = 0; // ms vor dem Landebeginn: ab hier ist sie ganz weg (größer = früher, 0 = genau bei Landebeginn; muss kleiner als BLUR_FADE sein). Kleiner Abstand zu BLUR_FADE = ebbt schnell ab
const BLUR_OUT = 0.7; // wie sie von BLUR_FADE bis BLUR_GONE schwächer wird: 0.05 = lange stark, dann plötzlich weg, 1 = weich, 2 = früher schwach, 4 = sehr früh schwach

// Streifen: Sie entstehen von selbst aus den Sternen der Seite, je nach Tempo. Anzahl, Größe und
// Helligkeit der Sterne stehen in stars.js
const STREAK_TIME = 222; // Länge der Streifen: so viele ms Flug zeigt ein Streifen bei Reisetempo, höher = länger, 0 = nur Punkte (bei weniger Tempo werden sie von selbst kürzer)

// Seitenbewegung (gilt für Streifen und Verzerrung zusammen)
const SWAY = 0.9; // wie stark Schwenk und Bogen der Kamera die Richtung von Streifen und Verzerrung mitneigen: 0 = gar nicht, alles strömt genau vom Ring weg, 0.3 = ein wenig, 1 = voll

// Verzerrung
const WARP = 0.5; // wie stark sich Planeten und Buzzer beim Vorbeiziehen vom Ring weg nach außen langziehen: 0 = gar nicht, 0.5 = leicht, 1 = deutlich, 2 = stark (je näher an der Kamera und je weiter weg vom Ring, desto länger; Schwenk und Bogen der Kamera zählen nur so weit, wie SWAY es zulässt)
const WARP_MAX = 2; // Obergrenze für das Langziehen: 0.5 = höchstens anderthalbmal so lang, 1 = doppelt, 1.5 = zweieinhalbmal
const WARP_FULL = 3000; // ms ab dem Klick: hier erreicht die Verzerrung ihre volle Stärke (größer = später)
const WARP_IN = 0.8; // wie sie bis WARP_FULL stärker wird: 0.5 = lange schwach, dann schnell, 1 = weich, 2 = früher stark, 4 = sehr früh stark
const WARP_FADE = 2000; // ms vor dem Landebeginn: ab hier wird die Verzerrung schwächer (größer = früher)
const WARP_GONE = 500; // ms vor dem Landebeginn: ab hier ist sie ganz weg (größer = früher, 0 = genau bei Landebeginn; muss kleiner als WARP_FADE sein)
const WARP_OUT = 0.6; // wie sie von WARP_FADE bis WARP_GONE schwächer wird: 0.05 = lange stark, dann plötzlich weg, 1 = weich, 2 = früher schwach, 4 = sehr früh schwach

// ---------------------------------------------------------------- Technik (normalerweise nicht ändern)
const HOLE = 9.5 / 24; // Innenradius des Rings im Verhältnis zu seiner Breite (.p-ring: 24px, Linie 2.5px)
const TILT = 0.42; // Neigung der Bahnen, muss zu orbits.js passen
const NEAR = 0.0015; // näher als das an der Kamera gilt als vorbeigeflogen (sehr Nahes wie das UI erst bei 2 % seiner Entfernung)
const ARC_POINTS = 64; // Punkte je halber Bahnlinie
const SWAY_LIMIT = 0.5; // Seitenbewegung höchstens so groß im Verhältnis zum Flug nach vorn: 0.5 = höchstens etwa 27° Neigung
const WARP_TIME = 200; // ms: Der Flug in dieser Zeit bestimmt, wie lang ein Teil bei voller Verzerrung wird
const DUST = 420; // Anzahl weiterer Sterne rund um die Flugbahn bis zum Ring (dahinter noch halb so viele); sie leuchten erst beim Näherkommen auf, sonst würde der Himmel unterwegs leer
const SAMPLES = 60; // Stützpunkte für die Planung des Wegs
const MAX_STEP = 15; // ms Flugzeit pro Bild höchstens: Hängt der Browser, hält der Flug kurz an, statt zu springen. Unter 17 läuft er auf Bildschirmen mit 60 Bildern/s etwas langsamer als eingestellt; mit 34 stimmt die Dauer bis hinunter zu 30 Bildern/s

const clamp = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const smooth = (x) => x * x * (3 - 2 * x);
/** Fläche unter der Kurve curve von 0 bis x (x = 0–1), einmal vorab in kleinen Schritten berechnet. */
function areaUnder(curve) {
  const STEPS = 400;
  const table = [0];
  for (let i = 1; i <= STEPS; i += 1) table.push(table[i - 1] + (curve((i - 1) / STEPS) + curve(i / STEPS)) / (2 * STEPS));
  return (x) => {
    const at = clamp(x) * STEPS;
    const i = Math.min(Math.floor(at), STEPS - 1);
    return table[i] + (table[i + 1] - table[i]) * (at - i);
  };
}

/** Strecke a–b auf das Rechteck box zuschneiden (Liang-Barsky); null, wenn sie außerhalb liegt. */
function clipSegment(a, b, box) {
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  for (const [p, q] of [[-dx, a.x - box.left], [dx, box.right - a.x], [-dy, a.y - box.top], [dy, box.bottom - a.y]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return null; if (t > t0) t0 = t; } else { if (t < t0) return null; if (t < t1) t1 = t; }
  }
  return [{ x: a.x + t0 * dx, y: a.y + t0 * dy }, { x: a.x + t1 * dx, y: a.y + t1 * dy }];
}

const centerOf = (r) => ({ x: r.left + r.width / 2, y: r.top + r.height / 2 });
function unionRect(elements) {
  let box = null;
  for (const el of elements) {
    const r = el.getBoundingClientRect();
    if (!r.width && !r.height) continue;
    box = box
      ? { left: Math.min(box.left, r.left), top: Math.min(box.top, r.top), right: Math.max(box.right, r.right), bottom: Math.max(box.bottom, r.bottom) }
      : { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
  }
  return box && { ...box, width: box.right - box.left, height: box.bottom - box.top };
}
const transformOf = (el) => {
  const value = getComputedStyle(el).transform;
  return value === 'none' ? '' : value;
};

/** Durchsichtige Schicht über der ganzen Seite, die keine Klicks abfängt. */
function addLayer(tag, style = {}) {
  const el = document.createElement(tag);
  el.setAttribute('aria-hidden', 'true');
  Object.assign(el.style, { position: 'fixed', inset: '0', zIndex: '60', pointerEvents: 'none' }, style);
  document.body.append(el);
  return el;
}
// Feste Unschärfe, die nur ein- und ausgeblendet wird: Für jede neue Stufe müsste die
// Grafikkarte sonst mitten im Flug ihre Zeichenprogramme übersetzen – das ruckelte.
const BLUR_LAYERS = [{ share: 0.35, from: 0, to: 0.45 }, { share: 1, from: 0.3, to: 1 }];
function addBlur(share, style) {
  const filter = `blur(${BLUR * share}px)`;
  return addLayer('div', { webkitBackdropFilter: filter, backdropFilter: filter, ...style });
}
const maskAround = (x, y, inner, outer) => `radial-gradient(circle at ${x.toFixed(0)}px ${y.toFixed(0)}px, transparent ${inner.toFixed(0)}px, #000 ${outer.toFixed(0)}px)`;

/**
 * Zeichnet die Unschärfe einmal praktisch unsichtbar, damit die Grafikkarte ihre
 * Zeichenprogramme schon beim Laden übersetzt und nicht mitten im ersten Flug.
 */
export function warmUpDive() {
  if (BLUR <= 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const mask = maskAround(60, 60, 10, 80);
  for (const { share } of BLUR_LAYERS) {
    const el = addBlur(share, { inset: 'auto auto 0 0', width: '120px', height: '120px', webkitMaskImage: mask, maskImage: mask });
    el.animate([{ opacity: 0.004 }, { opacity: 0.008 }], 300).finished.then(() => el.remove(), () => el.remove());
  }
}

/**
 * Startet den Flug und ruft danach done() auf. Liefert false, wenn kein Flug
 * möglich ist (dann normal weiterleiten). parts: [{ el, near?, body? }] – Seiteninhalte.
 * near: gehört zur Bedienoberfläche, also direkt vor der Kamera (Vielfaches von UI_NEAR);
 * ohne near steht das Teil in der Mitte des Systems (Buzzer).
 * body: Element, das als Hindernis zählt (sonst el). stars: der Sternenhimmel (stars.js).
 */
export function diveIntoRingPlanet({ parts, stars, done }) {
  const skies = [...document.querySelectorAll('.sky:not([hidden])')];
  if (!skies.length) return false;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const screen = { x: width / 2, y: height / 2 };
  const halfDiagonal = Math.hypot(width, height) / 2;

  // Bahnen aus den gezeichneten Bögen ablesen: "M x y A rx ry 0 0 sweep x y"
  const arcs = skies.flatMap((sky) => [...sky.querySelectorAll('svg > path')].map((path) => {
    const n = path.getAttribute('d').match(/-?[\d.]+/g).map(Number);
    return { sky, path, cx: n[0] - n[2], cy: n[1], rx: n[2], ry: n[3], front: n[6] === 1 };
  }));
  if (!arcs.length) return false;
  const middle = { x: arcs[0].cx, y: arcs[0].cy }; // Mitte des Systems (Buzzer)
  // Tiefe aus der Höhe im Bild: Alle Bahnen liegen in einer Ebene, die schräg nach hinten läuft.
  // Für so eine Ebene steigt 1 / Tiefe gleichmäßig nach unten an. Buzzer = 1, ganz hinten = SPACE.
  const outerRy = Math.max(...arcs.map((arc) => arc.ry));
  const heightAt = (y) => (y - middle.y) / outerRy; // −1 = ganz hinten (oben), 1 = ganz vorne (unten)
  const slope = 1 - 1 / Math.max(1, SPACE);
  const depthAt = (y) => 1 / Math.max(0.5 / Math.max(1, SPACE), 1 + slope * heightAt(y));
  // SYSTEM_SIZE: Abstände wachsen beim Anflug auf das k-Fache, Planeten und Buzzer langsamer. Sie
  // beginnen in ihrer Größe auf der Seite und nähern sich ihrer wahren (SYSTEM_SIZE-mal kleineren)
  const systemSize = Math.max(0.1, SYSTEM_SIZE);
  const bodyScale = (k) => 1 + (k - 1) / systemSize;

  // Die Planeten laufen während des Flugs ungestört weiter. Wo jeder zu welcher Zeit
  // steht, wird aus seinen Bahndaten berechnet – ohne ihn dafür anzuhalten (das ruckelte,
  // umso mehr, je schneller die Planeten liefen). Erst im ersten Bild übernimmt der Flug
  // ihre Uhr, im selben Takt.
  const T0 = document.timeline.currentTime;
  const clock = skies.flatMap((sky) => sky.getAnimations({ subtree: true }))
    .map((animation) => ({ animation, start: animation.currentTime, rate: animation.playState === 'running' ? animation.playbackRate : 0 }));
  const setClock = (t) => {
    for (const { animation, start, rate, pinned } of clock) if (!pinned) animation.currentTime = start + rate * t;
  };

  const planets = skies.flatMap((sky) => [...sky.querySelectorAll('.planet')]).map((planet) => {
    const body = planet.firstElementChild;
    // Gezeigte Größe ohne die Verkleinerung auf der Bahn. Riese und Saturn sind selbst nur eine
    // Hülle der Größe 0 – bei ihnen zählen die Formen darin (ohne den Mond)
    const m = new DOMMatrixReadOnly(getComputedStyle(planet).transform);
    const rect = unionRect(body.offsetWidth ? [body] : body.querySelectorAll('.p-ball, .ball, .rings i')) || { width: 1, height: 1 };
    const scale = Math.hypot(m.a, m.b) || 1;
    return { planet, body, base: transformOf(body), w: rect.width / scale, h: rect.height / scale };
  });
  const visible = (planet) => getComputedStyle(planet).opacity !== '0';
  const ringEl = [...document.querySelectorAll('.sky:not([hidden]) .p-ring')].find((ring) => visible(ring.closest('.planet')));
  if (!ringEl) return false;
  const ringPlanets = new Set([...document.querySelectorAll('.sky:not([hidden]) .p-ring')].map((ring) => ring.closest('.planet')));
  // Der Ringplanet steht doppelt da (vordere und hintere Bahnhälfte, je nach Seite sichtbar).
  // Im Flug laufen beide gemeinsam auf derselben Bahn; welcher zu sehen ist, schaltet showRing um.
  for (const entry of clock) {
    const { effect } = entry.animation;
    if (!effect || !ringPlanets.has(effect.target)) continue;
    entry.pinned = effect.getKeyframes().some((frame) => frame.opacity !== undefined || frame.visibility !== undefined);
  }

  // Jede der beiden Kopien kennt nur ihre eigene Bahnhälfte: An den Außenpunkten links und
  // rechts bliebe der angeflogene Ring stehen oder spränge zur anderen Seite. Für den Flug
  // bekommt er deshalb die ganze Bahn, zusammengesetzt aus beiden Hälften.
  const pathOf = (planet) => planet.getAnimations().find((animation) => animation.effect.getKeyframes()[0].transform);
  const halves = [...ringPlanets].map((planet) => ({ back: Boolean(planet.closest('.sky-back')), path: pathOf(planet) }));
  const backHalf = halves.find((half) => half.back && half.path);
  const frontHalf = halves.find((half) => !half.back && half.path);
  const ringFrames = halves.filter(({ path }) => path).map(({ path }) => ({ path, frames: path.effect.getKeyframes() }));
  if (backHalf && frontHalf) {
    const whole = [
      ...backHalf.path.effect.getKeyframes().filter((frame) => frame.computedOffset < 0.5),
      ...frontHalf.path.effect.getKeyframes().filter((frame) => frame.computedOffset >= 0.5)
    ].map(({ computedOffset, transform }) => ({ offset: computedOffset, transform }));
    for (const { path } of ringFrames) path.effect.setKeyframes(whole);
  }
  // Kommt der Ring im Flug am Buzzer vorbei nach vorne, muss er auch vor ihm gezeichnet werden (und
  // umgekehrt). Auf gleicher Höhe liegen beide weit auseinander, der Wechsel ist also nicht zu sehen.
  let ringInFront = null;
  const showRing = (front) => {
    if (front === ringInFront) return;
    ringInFront = front;
    for (const { animation, pinned } of clock) {
      if (pinned) animation.currentTime = animation.effect.getTiming().duration * (front ? 0.75 : 0.25);
    }
  };

  // Lage eines Planeten zur Flugzeit t aus den Stützpunkten seiner Bahn-Animation
  const numbers = (text, name) => {
    const match = String(text).match(new RegExp(`${name}\\(([^)]*)\\)`));
    return match ? match[1].split(',').map(parseFloat) : null;
  };
  const orbitOf = (planet) => {
    const origin = planet.parentElement.getBoundingClientRect();
    const orbit = { origin: { x: origin.left, y: origin.top }, path: null, shown: null };
    for (const animation of planet.getAnimations()) {
      const timing = clock.find((entry) => entry.animation === animation);
      if (!timing) continue;
      const frames = animation.effect.getKeyframes();
      const duration = animation.effect.getTiming().duration;
      if (frames[0].transform) {
        orbit.path = { timing, duration, frames: frames.map((frame) => {
          const [x, y] = numbers(frame.transform, 'translate3d') || [0, 0];
          return { offset: frame.computedOffset, x, y, scale: (numbers(frame.transform, 'scale') || [1])[0] };
        }) };
      } else if (frames[0].opacity !== undefined) {
        orbit.shown = { timing, duration, frames: frames.map((frame) => ({ offset: frame.computedOffset, on: Number(frame.opacity) > 0 })) };
      }
    }
    return orbit;
  };
  const phase = ({ timing, duration }, t) => {
    const time = timing.start + timing.rate * t;
    return (((time % duration) + duration) % duration) / duration;
  };
  const stateAt = (orbit, t) => {
    const { path, shown } = orbit;
    let at = { x: 0, y: 0, scale: 1 };
    if (path) {
      const p = phase(path, t);
      const { frames } = path;
      let k = 0;
      while (k < frames.length - 2 && frames[k + 1].offset < p) k += 1;
      const [from, to] = [frames[k], frames[k + 1]];
      const f = to.offset > from.offset ? clamp((p - from.offset) / (to.offset - from.offset)) : 0;
      at = { x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f, scale: from.scale + (to.scale - from.scale) * f };
    }
    let on = true;
    if (shown) {
      const p = phase(shown, t);
      for (const frame of shown.frames) if (frame.offset <= p) on = frame.on;
    }
    return { x: orbit.origin.x + at.x, y: orbit.origin.y + at.y, scale: at.scale, on };
  };

  const read = (planet) => {
    const r = planet.getBoundingClientRect();
    const m = new DOMMatrixReadOnly(getComputedStyle(planet).transform);
    return { x: r.left, y: r.top, m, scale: Math.hypot(m.a, m.b) || 1 };
  };
  const ringOrbit = orbitOf(ringEl.closest('.planet'));
  // Ein Ring hinten auf der Bahn ist weiter weg: Der Flug dorthin dauert etwas länger. Bewusst
  // nicht nach SPACE gerechnet – sonst änderte die Tiefe des Systems auch die Dauer des Flugs
  const stretch = clamp(1 - heightAt(stateAt(ringOrbit, 0).y) * (Math.sqrt(1 - TILT * TILT) / 2), 0.5, 2) ** FAR;
  const startTime = Math.max(0, START_TIME);
  const flyTime = Math.max(0, FLY_TIME * stretch);
  const landTime = Math.max(0, LAND_TIME);
  const flight = Math.max(1, startTime + flyTime + landTime);
  const times = Array.from({ length: SAMPLES + 1 }, (_, i) => (i / SAMPLES) * flight);
  const ringSize = ringEl.getBoundingClientRect().width / (stateAt(ringOrbit, 0).scale || 1);
  const ringTrack = times.map((t) => {
    const at = stateAt(ringOrbit, t);
    return { x: at.x, y: at.y, width: ringSize * at.scale };
  });

  // Kamera: Tiefe z und seitliche Lage. Sie verfolgt den Ring auf seiner Bahn und steht
  // am Ende kurz vor ihm, genau mittig.
  const last = ringTrack[SAMPLES];
  // Endgröße: Das Ringloch reicht gerade über die Bildecken – so endet die Landung sichtbar
  const zoom = Math.max(2, (1.04 * halfDiagonal) / (HOLE * last.width));
  const world = (p, d) => ({ x: screen.x + (p.x - screen.x) * d, y: screen.y + (p.y - screen.y) * d });
  // Kamerafahrt über die Zeit, gemessen an der echten Größe des Rings (1 = Start, endSize = Ende).
  // Start und Flug als Strecke, wie in echt: Die Kamera kommt gleichmäßig voran, Buzzer und
  // Planeten ziehen stetig vorbei; der Ring erschiene so groß wie 1 / Rest-Abstand (gezeigt
  // wird er bis zum Landebeginn nach RING_LATE, siehe unten).
  // Tempo: Start ∝ s^START_CURVE bis zum Reisetempo, gleich bleibend, in den letzten
  // FLY_BRAKE ms weicher Abfall (braked) bis zum Tempo des Schwebens. Das Reisetempo ergibt sich
  // daraus, dass die Kamera bei Landebeginn genau so nah ist, dass der Ring LAND_SIZE hat.
  // Landung im Zoom (Logarithmus der Größe, gleiche Schritte wirken gleich schnell): erst
  // LAND_HOLD ms gleichmäßig (Schweben), dann immer schneller: 1 + (LAND_BOOST − 1)·s^LAND_CURVE.
  const endSize = zoom;
  const startCurve = Math.max(0, START_CURVE);
  // Bremsen: Anteil des Reisetempos über s = 0–1. Die S-Kurve beginnt und endet flach, so geht das
  // Tempo ohne Ruck ins Schweben über. brakedWay = Weg bis s (Fläche unter der Kurve)
  const brakeCurve = Math.max(0.1, BRAKE_CURVE);
  const braked = (s) => (1 - smooth(clamp(s))) ** brakeCurve;
  const brakedWay = areaUnder(braked);
  const landCurve = Math.max(0, LAND_CURVE);
  const landBoost = Math.max(0, LAND_BOOST - 1); // Zuwachs des Tempos bis zum Ende des Sturzes
  const brakeTime = clamp(FLY_BRAKE, 0, flyTime);
  const cruiseTime = flyTime - brakeTime;
  const holdTime = clamp(LAND_HOLD, 0, landTime);
  const easeTime = landTime - holdTime;
  const landSize = clamp((LAND_SIZE * height) / last.width, Math.min(1.05, endSize), endSize * 0.95);
  const landZoom = Math.log(endSize / landSize); // Zoom in der Landung
  const landWay = holdTime + easeTime * (1 + landBoost / (landCurve + 1));
  const landRate = landWay > 0 ? landZoom / landWay : 0; // Zoom je ms beim Schweben
  const flyDistance = 1 - 1 / landSize; // Strecke bis Landebeginn (Abstand am Start = 1)
  const hoverSpeed = landRate / landSize; // Strecke je ms beim Schweben (Zoom-Tempo · Rest-Abstand)
  const startWay = startTime / (startCurve + 1); // Weg im Start bei Reisetempo 1
  const brakeDrop = brakeTime * (1 - brakedWay(1)); // Weg, der beim Bremsen bis auf Tempo 0 fehlen würde
  const fullWay = startWay + cruiseTime + brakeTime - brakeDrop;
  const cruiseSpeed = fullWay > 0 ? Math.max(0, (flyDistance - hoverSpeed * brakeDrop) / fullWay) : 0; // Strecke je ms
  // SPACING: Derselbe Weg in derselben Zeit, aber am Anfang kommt die Kamera viel weniger voran
  // und holt es danach auf. x = Anteil der Strecke bis Landebeginn. Bei x = 1 ist die Steigung 1:
  // Das Tempo geht also ohne Knick ins Schweben über.
  const spacing = Math.max(1, SPACING);
  const spaced = (x) => x ** spacing * (1 + (spacing - 1) * (1 - x));
  const sizeAt = (t) => {
    if (t >= flight) return endSize;
    if (t <= 0) return 1;
    const flown = t - startTime;
    if (flown < flyTime) {
      let travelled;
      if (t < startTime) travelled = cruiseSpeed * startWay * (t / startTime) ** (startCurve + 1);
      else if (flown < cruiseTime) travelled = cruiseSpeed * (startWay + flown);
      else {
        const s = (flown - cruiseTime) / brakeTime;
        travelled = cruiseSpeed * (startWay + cruiseTime) + brakeTime * (hoverSpeed * s + (cruiseSpeed - hoverSpeed) * brakedWay(s));
      }
      return 1 / Math.max(1 / landSize, 1 - flyDistance * spaced(clamp(travelled / flyDistance)));
    }
    const landed = Math.min(flown - flyTime, landTime);
    let zoomed = landed;
    if (landed >= holdTime) {
      const s = easeTime > 0 ? (landed - holdTime) / easeTime : 1;
      zoomed = holdTime + easeTime * (s + (landBoost * s ** (landCurve + 1)) / (landCurve + 1));
    }
    return Math.min(endSize, landSize * Math.exp(landRate * zoomed));
  };
  // Tempo der Kamera im Flug: 0 im Stand und beim Schweben, 1 bei Reisetempo
  const paceAt = (t) => {
    const flown = t - startTime;
    if (t <= 0 || flown >= flyTime) return 0;
    if (flown < 0) return (t / startTime) ** startCurve;
    return flown < cruiseTime ? 1 : braked((flown - cruiseTime) / brakeTime);
  };
  // Stärke eines Effekts über die Flugzeit (0–1): steigt weich bis full (Form: rising), auch über
  // das Ende des Starts hinaus, und fällt weich von fade bis gone vor dem Landebeginn (Form: falling)
  const strength = (full, rising, fade, gone, falling) => (t) => {
    const goneTime = Math.max(0, gone);
    const left = startTime + flyTime - t - goneTime; // ms, bis er ganz weg ist
    if (t <= 0 || left <= 0) return 0;
    const rise = smooth(clamp(t / Math.max(1, full)) ** startCurve) ** (1 / Math.max(0.01, rising));
    const fall = braked(1 - left / Math.max(1, fade - goneTime)) ** Math.max(0.01, falling);
    return rise * fall;
  };
  const blurAt = strength(BLUR_FULL, BLUR_IN, BLUR_FADE, BLUR_GONE, BLUR_OUT); // Unschärfe
  const warpAt = strength(WARP_FULL, WARP_IN, WARP_FADE, WARP_GONE, WARP_OUT); // Verzerrung
  // Eigene Größe des Zielrings bis zum Landebeginn: Die Kamera fliegt wie oben (alles andere
  // bewegt sich mit ihr), der Ring aber wächst nach seiner eigenen Kurve. Bei Landebeginn hat
  // er wieder genau seine echte Größe und wächst so schnell wie beim Schweben weiter.
  // Wachstum (im Zoom) über x = Anteil der Zeit bis zum Landebeginn:
  //   e · smooth(x)  +  A · x^RING_LATE · (1 − x)^RING_SOFT
  // e = Wachstum beim Schweben; der zweite Teil ist der Wachstumsschub: RING_LATE schiebt ihn
  // nach hinten, RING_SOFT lässt ihn weicher ins Schweben auslaufen. Am Landebeginn ändert
  // sich das Wachstum dadurch weder sprunghaft noch mit einem Knick.
  const ringTime = startTime + flyTime;
  const ringZoom = Math.log(landSize);
  const ringEnd = ringZoom > 0 ? (landRate * ringTime) / ringZoom : 0; // e, bezogen auf x
  const ringLate = Math.max(0, RING_LATE);
  const ringSoft = Math.max(1, RING_SOFT);
  const pushAt = areaUnder((x) => x ** ringLate * (1 - x) ** ringSoft);
  const pushSize = Math.max(0, 1 - ringEnd / 2) / pushAt(1); // A
  const ringShare = (x) => ringEnd * (x ** 3 - x ** 4 / 2) + pushSize * pushAt(x); // ∫ smooth = x³ − x⁴/2
  const ringFull = ringShare(1) || 1;
  const ringScaleAt = (t) => {
    if (t >= ringTime || ringZoom <= 0 || t <= 0) return 1;
    return Math.exp((ringZoom * ringShare(t / ringTime)) / ringFull) / sizeAt(t);
  };
  // Fortschritt (für Ausrichten und Umwege) = Anteil des Zooms
  const progressAt = (t) => Math.log(sizeAt(t)) / Math.log(endSize);
  const ALIGNED = 0.9; // ab hier (Anteil des Zooms) steht der Ring in der Mitte
  const detours = [];
  // Anteil eines Umwegs bei dieser Kamera. Nach dem Passieren schrumpft er mit dem Abstand
  // zum Ziel – sonst würde die Rückkehr kurz vor dem Ring stark vergrößert und er spränge.
  const bump = (detour, cam) => {
    if (cam.z <= detour.depth) return smooth(clamp(cam.z / detour.depth));
    const to = Math.max(ALIGNED, detour.progress + 0.05);
    return ((cam.depth - cam.z) / (cam.depth - detour.depth)) * (1 - smooth(clamp((cam.progress - detour.progress) / (to - detour.progress))));
  };
  const turnStart = Math.max(0, TURN_START);
  const turnTime = Math.max(1, ringTime - Math.max(0, TURN_END) - turnStart);
  const cameraAt = (t, target) => {
    const depth = depthAt(target.y);
    const progress = progressAt(t);
    const z = depth * (1 - 1 / sizeAt(t)); // Größe = Abstand vorher / Abstand jetzt
    const goal = world(target, depth);
    // Grundweg: geradeaus auf den Ring zu. Dabei bleibt der Ring im Bild, wo er ist, und alles
    // andere zieht von ihm weg nach außen – Nahes schnell, Fernes kaum.
    const way = z / depth;
    const cam = { z, x: screen.x + (goal.x - screen.x) * way, y: screen.y + (goal.y - screen.y) * way, progress, depth, goal };
    // Schwenk: Die Kamera dreht sich aus dem Stand weich zum Ring, bis er in der Bildmitte steht.
    // Wie beim Kopfdrehen wandert dabei das ganze Bild gemeinsam.
    const aimX = clamp((t - turnStart) / turnTime);
    const aim = aimX * aimX * aimX * (aimX * (aimX * 6 - 15) + 10);
    cam.panX = (screen.x - target.x) * aim;
    cam.panY = (screen.y - target.y) * aim;
    // Ausweichen: Macht die Kamera einen Bogen, dreht sie sich so weit mit, dass der Ring auf
    // seinem ruhigen Weg zur Bildmitte bleibt – das Hindernis zieht weich unter ihr durch
    cam.lookX = 0;
    cam.lookY = 0;
    for (const detour of detours) {
      const s = bump(detour, cam);
      cam.x += detour.x * s;
      cam.y += detour.y * s;
      cam.lookX += (detour.x * s) / (depth - z);
      cam.lookY += (detour.y * s) / (depth - z);
    }
    return cam;
  };
  const cams = times.map((t, i) => cameraAt(t, ringTrack[i]));
  const targetDepth = cams[SAMPLES].depth;

  // Umwege: Läge die Kamera beim Passieren eines Hindernisses in ihm, weicht sie zu der
  // Seite aus, auf der das Ziel liegt – z. B. über den Buzzer, wenn der Ring dahinter oben ist.
  const passing = (depth) => cams.findIndex((cam) => cam.z >= depth);
  // Kamera in dem Moment, in dem sie an dieser Tiefe vorbeikommt (zwischen den Stützpunkten genauer gesucht)
  const cameraPassing = (depth) => {
    const i = passing(depth);
    if (i < 1) return null;
    const [from, to] = [ringTrack[i - 1], ringTrack[i]];
    let [early, late] = [0, 1];
    const at = (part) => cameraAt(times[i - 1] + (times[i] - times[i - 1]) * part, { x: from.x + (to.x - from.x) * part, y: from.y + (to.y - from.y) * part });
    for (let n = 0; n < 12; n += 1) {
      const half = (early + late) / 2;
      if (at(half).z < depth) early = half; else late = half;
    }
    return at(late);
  };
  const obstacles = [];
  for (const { planet } of planets) {
    if (ringPlanets.has(planet) || !visible(planet)) continue;
    const box0 = unionRect(planet.querySelectorAll('*'));
    if (!box0) continue;
    const orbit = orbitOf(planet);
    const now = stateAt(orbit, 0);
    obstacles.push({
      at: (i) => {
        const then = stateAt(orbit, times[i]);
        if (!then.on) return null;
        // heutigen Umriss an die spätere Stelle und Größe versetzen
        const k = then.scale / (now.scale || 1);
        const box = {
          left: then.x + (box0.left - now.x) * k, right: then.x + (box0.right - now.x) * k,
          top: then.y + (box0.top - now.y) * k, bottom: then.y + (box0.bottom - now.y) * k,
          width: box0.width * k, height: box0.height * k
        };
        return { box, depth: depthAt((box.top + box.bottom) / 2) };
      }
    });
  }
  const content = parts.filter(({ el }) => el && el.getClientRects().length).map(({ el, near, body }) => {
    // Das UI rückt mit SPACING mit, damit es zur selben Zeit vorbei ist wie ohne
    const reach = targetDepth * flyDistance;
    const depth = near ? reach * spaced(clamp(Math.max(2 * NEAR, UI_NEAR * near) / reach)) : 1;
    const rect = el.getBoundingClientRect();
    const box = unionRect([body || el]);
    obstacles.push({ at: () => ({ box, depth, near: Boolean(near) }) });
    return { el, depth, rect, center: centerOf(rect), round: !near };
  });
  const found = [];
  for (const obstacle of obstacles) {
    // Tiefe beim Start schätzen, dann Lage zu dem Zeitpunkt nehmen, an dem die Kamera dort ist
    const first = obstacle.at(0);
    if (!first || first.depth >= targetDepth - 0.02) continue;
    const i = passing(first.depth);
    const then = i > 0 ? obstacle.at(i) : null;
    if (then && then.depth < targetDepth - 0.02) found.push(then);
  }
  for (const { box: shown, depth, near } of found.sort((a, b) => a.depth - b.depth)) {
    // Beim Vorbeiflug haben Planeten und Buzzer ihre wahre Größe
    const half = near ? 0.5 : 0.5 / systemSize;
    const middleOf = centerOf(shown);
    const box = {
      left: middleOf.x - shown.width * half, right: middleOf.x + shown.width * half,
      top: middleOf.y - shown.height * half, bottom: middleOf.y + shown.height * half
    };
    const cam = cameraPassing(depth); // mit den bisherigen Umwegen
    if (!cam) continue;
    const a = world({ x: box.left, y: box.top }, depth);
    const b = world({ x: box.right, y: box.bottom }, depth);
    const margin = Math.max(0, PASS_GAP) * Math.min(b.x - a.x, b.y - a.y) + 24 * depth;
    if (cam.x < a.x - margin || cam.x > b.x + margin || cam.y < a.y - margin || cam.y > b.y + margin) continue;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    // Planeten und Buzzer: auf der Seite vorbei, auf der das Ziel liegt. Das UI soll zu der Seite
    // hinausziehen, an der es steht – die Kamera weicht also zur Bildmitte aus
    const side = { x: screen.x - (box.left + box.right) / 2, y: screen.y - (box.top + box.bottom) / 2 };
    const atEdge = near && Math.max(Math.abs(side.x) / width, Math.abs(side.y) / height) > 0.1;
    const toGoal = atEdge ? side : { x: cam.goal.x - mid.x, y: cam.goal.y - mid.y };
    const detour = { depth, progress: cam.progress, x: 0, y: 0 };
    const sideways = atEdge
      ? Math.abs(side.x) / width > Math.abs(side.y) / height
      : Math.abs(toGoal.x) / (b.x - a.x) > Math.abs(toGoal.y) / (b.y - a.y);
    if (sideways) {
      detour.x = toGoal.x > 0 ? b.x + margin - cam.x : a.x - margin - cam.x;
    } else {
      detour.y = toGoal.y > 0 ? b.y + margin - cam.y : a.y - margin - cam.y;
    }
    detours.push(detour);
  }

  // Abbildung eines Punkts p (Tiefe d) bei Kamera (L, z): Lage und Vergrößerung
  const project = (cam, p, d) => {
    const w = world(p, d);
    const distance = d - cam.z;
    return { x: screen.x + cam.panX + cam.lookX + (w.x - cam.x) / distance, y: screen.y + cam.panY + cam.lookY + (w.y - cam.y) / distance, k: d / distance, ahead: distance > Math.min(NEAR, d * 0.02) };
  };
  // Ist das Innere des Rings größer als das Bild, verdeckt es alles, was dahinter liegt
  const coveredAt = (cam) => HOLE * last.width * (cam.depth / (cam.depth - cam.z)) > halfDiagonal;
  const view = { left: -40, top: -40, right: width + 40, bottom: height + 40 };
  const onScreen = (x, y, size) => x + size > 0 && x - size < width && y + size > 0 && y - size < height;
  // Sofort weg statt Überblendung, sobald etwas hinter der Kamera, ganz außerhalb des
  // Bildes oder vom Ringinneren verdeckt ist
  const show = (el, on) => { el.style.opacity = on ? '' : '0'; };

  // Die Bahnlinien zeichnet während des Flugs eine Zeichenfläche statt der SVG-Linien:
  // Jede Änderung an SVG zwänge Firefox, die ganze Seite neu aufzubereiten – das ruckelte.
  const ratio = window.devicePixelRatio || 1;
  const boards = skies.map((sky) => {
    const svg = sky.querySelector('svg');
    const sample = svg.querySelector('path');
    const style = sample ? getComputedStyle(sample) : null;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    Object.assign(canvas.style, { position: 'absolute', left: '0', top: '0', width: `${width}px`, height: `${height}px`, pointerEvents: 'none' });
    svg.after(canvas);
    svg.style.visibility = 'hidden';
    const context = canvas.getContext('2d');
    if (style) {
      context.strokeStyle = style.stroke;
      context.globalAlpha = Number(style.strokeOpacity);
      context.lineWidth = parseFloat(style.strokeWidth) * ratio;
      context.lineCap = style.strokeLinecap;
      context.setLineDash(style.strokeDasharray.split(/[ ,]+/).map((value) => parseFloat(value) * ratio));
    }
    return { svg, canvas, context, arcs: arcs.filter((arc) => arc.sky === sky) };
  });

  // Bewegungsunschärfe: zwei Schichten über der Seite zeichnen alles darunter unscharf, zum Rand
  // hin stärker. Sie geht vom Ring aus, denn auf ihn fliegt die Kamera zu – er selbst bleibt scharf.
  // Sterne: die der Seite, jeder an seinem Platz, samt denen knapp außerhalb, die der Schwenk ins Bild holt …
  const swing = { x: screen.x - last.x, y: screen.y - last.y };
  const margin = 120;
  const field = stars.stars.filter((star) => star.x > -margin - Math.max(0, swing.x) && star.x < width + margin - Math.min(0, swing.x)
    && star.y > -margin - Math.max(0, swing.y) && star.y < height + margin - Math.min(0, swing.y));
  // … und weitere wie ein Tunnel rund um die Flugbahn, bis ein Stück hinter den Ring. Sie sind beim
  // Klick noch zu weit weg, um zu leuchten, und werden erst im Abstand reach langsam sichtbar
  const reach = 0.5 * targetDepth;
  const path = times.map((time, i) => cameraAt(time, ringTrack[i]));
  const dust = [];
  for (let i = 0; i < (stars.stars.length ? DUST * 1.5 : 0); i += 1) {
    const d = ((i + Math.random()) / DUST) * targetDepth;
    const at = path.find((cam) => cam.z >= d) || path[SAMPLES];
    const angle = Math.random() * 2 * Math.PI;
    const far = halfDiagonal * (0.04 + 0.3 * Math.random());
    const w = { x: at.x + Math.cos(angle) * far, y: at.y + Math.sin(angle) * far };
    if (d > reach) dust.push({ x: screen.x + (w.x - screen.x) / d, y: screen.y + (w.y - screen.y) / d, d, ...starLook() });
  }
  dust.sort((a, b) => a.tint - b.tint);
  const blurs = BLUR > 0 ? BLUR_LAYERS.map(({ share, from, to }) => ({ el: addBlur(share, { display: 'none' }), from, to })) : [];
  const trail = []; // die Kamera in den letzten Bildern, für Streifen und Verzerrung
  let slow = 0; // zu langsame Bilder: Schafft der Rechner die Unschärfe nicht, fällt sie weg
  /** Kamera zur Zeit time, zwischen den letzten Bildern gemittelt – so ändern sich Streifen und Verzerrung stufenlos. */
  function cameraBefore(time) {
    const next = trail.findIndex((entry) => entry.t >= time);
    if (next <= 0) return trail[0].cam;
    const [from, to] = [trail[next - 1], trail[next]];
    const part = (time - from.t) / (to.t - from.t);
    const mix = (key) => from.cam[key] + (to.cam[key] - from.cam[key]) * part;
    return { x: mix('x'), y: mix('y'), z: mix('z'), lookX: mix('lookX'), lookY: mix('lookY'), panX: mix('panX'), panY: mix('panY') };
  }
  /**
   * Weg auf dem Bildschirm, für Streifen und Verzerrung: wie weit der Punkt p (Tiefe d, jetzt bei q)
   * seit der Kamera before geströmt ist. Der Ring (focus) ist der Fluchtpunkt: Der Flug nach vorn
   * zieht alles auf geraden Linien von ihm weg. Dazu kommt ein kleiner Teil (SWAY) der Seitenbewegung
   * aus Schwenk und Bogen. Er bleibt immer kleiner als der Flug nach vorn, neigt also nur die Richtung.
   */
  function flowOf(before, cam, focus, q, p, d) {
    const rushed = clamp((cam.z - before.z) / (d - before.z)); // Anteil des heutigen Abstands zum Ring
    const x = (q.x - focus.x) * rushed;
    const y = (q.y - focus.y) * rushed;
    const most = SWAY_LIMIT * Math.hypot(x, y);
    if (SWAY <= 0 || most < 0.001) return { x, y };
    const from = project(before, p, d);
    const sideX = SWAY * (q.x - from.x - x);
    const sideY = SWAY * (q.y - from.y - y);
    const soft = most / (most + Math.hypot(sideX, sideY)); // nähert sich weich der Grenze
    return { x: x + sideX * soft, y: y + sideY * soft };
  }
  /**
   * Verzerrung beim Vorbeiziehen: Ein Teil wird in Richtung seines Wegs flow (siehe flowOf) umso
   * länger, je weiter dieser ist (höchstens WARP_MAX). Die Kante auf der Seite des Rings bleibt
   * stehen: Es wird nur nach außen länger. Liefert Matrix und Verschiebung (x, y) dazu; power ist
   * die Stärke (0–1), w und h die gezeigte Größe in Pixeln, round: rund statt rechteckig.
   */
  function warpOf(flow, power, w, h, round) {
    const way = Math.hypot(flow.x, flow.y);
    if (power <= 0 || WARP <= 0 || WARP_MAX <= 0 || way < 0.01) return { a: 1, b: 0, d: 1, x: 0, y: 0, length: 1 };
    const [ux, uy] = [flow.x / way, flow.y / way];
    const size = round ? Math.hypot(w * ux, h * uy) : Math.abs(w * ux) + Math.abs(h * uy); // Ausdehnung auf dieser Linie
    const extra = power * WARP_MAX * (1 - Math.exp((-WARP * way) / (size * WARP_MAX))); // nähert sich weich der Grenze
    return { a: 1 + extra * ux * ux, b: extra * ux * uy, d: 1 + extra * uy * uy, x: (ux * extra * size) / 2, y: (uy * extra * size) / 2, length: 1 + extra };
  }
  function drawBlur(focus, frameTime) {
    const blur = blurAt(t);
    if (blur > 0 && frameTime > 40) slow += 1;
    // Schon ab dem ersten Bild praktisch unsichtbar dabei: Das Anlegen der Schicht kostet
    // Firefox einen Moment, und der fällt nicht auf, solange die Kamera noch steht
    const blurOn = (blur > 0 || t < startTime) && slow < 8;
    for (const { el, from, to } of blurs) {
      el.style.display = blurOn ? '' : 'none';
      if (!blurOn) continue;
      const inner = halfDiagonal * (BLUR_CLEAR + from * (1 - BLUR_CLEAR));
      const outer = halfDiagonal * (BLUR_CLEAR + to * (1 - BLUR_CLEAR));
      const mask = maskAround(focus.x, focus.y, inner, outer);
      el.style.opacity = Math.max(0.004, blur).toFixed(3);
      el.style.webkitMaskImage = mask;
      el.style.maskImage = mask;
    }
  }
  /** Sterne: als Punkt oder als Strich entlang des Wegs, den sie seit der Kamera before zurückgelegt haben. */
  function drawStars(cam, before, focus) {
    stars.begin();
    const draw = (star, born) => {
      const to = project(cam, star, star.d);
      if (!to.ahead) return;
      const light = born ? star.light * smooth(clamp(1 - (star.d - cam.z) / reach)) : star.light * Math.min(2, Math.sqrt(to.k));
      if (light < 0.01) return;
      const flow = flowOf(before, cam, focus, to, star, star.d);
      const piece = clipSegment({ x: to.x - flow.x, y: to.y - flow.y }, to, view);
      if (piece) stars.paint(star, piece[0], piece[1], light, star.size * (born ? 1 : Math.min(2, to.k ** 0.3)));
    };
    for (const star of field) draw(star, false);
    for (const star of dust) draw(star, true);
  }

  // Woran die Kamera vorbei ist, das bleibt bis zum Ende des Flugs weg – auch wenn der Ring der
  // Kamera auf seiner Bahn entgegenkommt und sie dadurch kurz langsamer wird
  const passed = new Set();
  const isPassed = (el, q) => {
    if (!q.ahead) passed.add(el);
    return passed.has(el);
  };
  const ringIndex = planets.findIndex(({ body }) => body === ringEl);
  document.documentElement.classList.add('is-diving');
  stars.hold(true);
  for (const { body } of planets) body.style.transformOrigin = '0 0'; // um den Bahnpunkt vergrößern, nicht um die eigene Mitte
  for (const { el } of content) el.style.transformOrigin = '0 0';

  // Jedes Bild: Planeten weiterlaufen lassen, Kamera aus der echten Lage des Rings
  // bestimmen, dann alles – Planeten, Seitenteile, Bahnlinien – mit derselben Kamera
  // setzen. So bleiben die Bahnen genau auf ihren Planeten.
  let frame = 0;
  let timer = 0;
  let taken = false;
  let t = 0;
  let previousNow = 0;
  function step(now) {
    // Bleibt der Browser ein Bild lang hängen (Firefox beim ersten Umbau der Seite), läuft
    // die Flugzeit nur um ein normales Bild weiter: kurzes Anhalten statt Sprung der Planeten
    const frameTime = taken ? now - previousNow : 0;
    t = taken ? t + Math.min(frameTime, MAX_STEP) : Math.max(0, now - T0);
    previousNow = now;
    if (!taken) {
      taken = true;
      for (const { animation } of clock) animation.pause();
    }
    setClock(t);
    // Zuerst alles lesen, dann alles schreiben
    const placed = planets.map(({ planet }) => read(planet));
    // Bahnpunkt des Rings (der Ring selbst ist schon verschoben)
    showRing(placed[ringIndex].y >= middle.y);
    const cam = cameraAt(t, placed[ringIndex]);
    trail.push({ t, cam });
    const focus = project(cam, placed[ringIndex], cam.depth); // der Ring auf dem Bildschirm
    while (trail.length > 2 && trail[1].t <= t - Math.max(STREAK_TIME, WARP_TIME)) trail.shift();
    const streakFrom = cameraBefore(t - STREAK_TIME * paceAt(t)); // langsamer = kürzer belichtet
    const warpFrom = cameraBefore(t - WARP_TIME);
    const warpPower = warpAt(t);
    const covered = coveredAt(cam);
    const hidden = (d) => covered && d > cam.depth * 1.005; // hinter dem Ring, dessen Inneres schon das Bild füllt
    let disc = null; // Scheibe des Zielrings auf dem Bildschirm

    planets.forEach(({ planet, body, base, w, h }, n) => {
      const isRing = ringPlanets.has(planet);
      const p = placed[n];
      const d = depthAt(p.y);
      const q = project(cam, p, d);
      const k = isRing ? q.k * ringScaleAt(t) : bodyScale(q.k); // der Zielring nach seiner eigenen Größe
      const warp = isRing || !q.ahead ? null : warpOf(flowOf(warpFrom, cam, focus, q, p, d), warpPower, w * k * p.scale, h * k * p.scale, true); // der Zielring bleibt rund
      const on = !isPassed(body, q) && (isRing || !hidden(d)) && onScreen(q.x, q.y, 120 * Math.max(k, isRing ? q.k : 0) * p.scale * (warp ? warp.length : 1));
      show(body, on);
      if (!on) return;
      // Innerhalb einer Ebene: Näheres vor dem Ring, Ferneres dahinter
      const level = isRing ? '1' : d < cam.depth ? '2' : '0';
      if (planet.style.zIndex !== level) planet.style.zIndex = level;
      // Im eigenen (gedrehten, verkleinerten) Koordinatensystem des Planeten verschieben
      const { a, b, c, d: e } = p.m;
      const det = a * e - b * c || 1;
      const dx = q.x - p.x + (warp ? warp.x : 0);
      const dy = q.y - p.y + (warp ? warp.y : 0);
      if (n === ringIndex) disc = { x: q.x, y: q.y, r: (ringSize * p.scale * k) / 2 };
      let bend = '';
      if (warp && warp.length > 1.001) {
        // Dieselbe Verzerrung, umgerechnet in das Koordinatensystem des Planeten
        const bent = p.m.inverse().multiply(new DOMMatrix([warp.a, warp.b, warp.b, warp.d, 0, 0])).multiply(p.m);
        bend = `matrix(${[bent.a, bent.b, bent.c, bent.d].map((v) => v.toFixed(5)).join(', ')}, 0, 0) `;
      }
      body.style.transform = `translate(${((e * dx - c * dy) / det).toFixed(2)}px, ${((a * dy - b * dx) / det).toFixed(2)}px) ${bend}scale(${k.toFixed(4)}) ${base}`;
    });
    for (const { el, depth, rect, center, round } of content) {
      const q = project(cam, center, depth);
      const k = round ? bodyScale(q.k) : q.k; // nur der Buzzer gehört zum System, das UI nicht
      const flow = q.ahead ? flowOf(warpFrom, cam, focus, q, center, depth) : { x: 0, y: 0 };
      const warp = warpOf(flow, warpPower, rect.width * k, rect.height * k, round);
      const on = !isPassed(el, q) && !hidden(depth) && onScreen(q.x, q.y, Math.max(rect.width, rect.height) * k * warp.length);
      show(el, on);
      if (!on) continue;
      const w = { x: k * (center.x - rect.left), y: k * (center.y - rect.top) };
      const x = q.x + warp.x - rect.left - warp.a * w.x - warp.b * w.y;
      const y = q.y + warp.y - rect.top - warp.b * w.x - warp.d * w.y;
      el.style.transform = `matrix(${[warp.a, warp.b, warp.b, warp.d].map((v) => (v * k).toFixed(5)).join(', ')}, ${x.toFixed(2)}, ${y.toFixed(2)})`;
    }

    // Nur den sichtbaren Teil zeichnen: Kurz vor dem Ziel lägen die Punkte sonst Millionen
    // Pixel weit draußen – und das wären Millionen unsichtbarer Striche
    for (const { context, canvas, arcs: own } of boards) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      if (covered) continue;
      context.beginPath();
      for (const arc of own) {
        let previous = null; // letzter Punkt vor der Kamera
        let end = null; // wo der gezeichnete Linienzug gerade endet
        for (let i = 0; i <= ARC_POINTS; i += 1) {
          const angle = (i / ARC_POINTS) * Math.PI;
          const p = { x: arc.cx + arc.rx * Math.cos(angle), y: arc.cy + (arc.front ? 1 : -1) * arc.ry * Math.sin(angle) };
          const q = project(cam, p, depthAt(p.y));
          if (!q.ahead) { previous = null; end = null; continue; }
          const piece = previous && clipSegment(previous, q, view);
          previous = q;
          if (!piece) { end = null; continue; }
          const [from, to] = piece;
          if (!end || Math.abs(end.x - from.x) > 0.05 || Math.abs(end.y - from.y) > 0.05) context.moveTo(from.x * ratio, from.y * ratio);
          context.lineTo(to.x * ratio, to.y * ratio);
          end = to;
        }
      }
      context.stroke();
      // Keine Bahnlinie durch den Zielring: Liegt er in der hinteren Ebene, liefen die vorderen
      // Linien sonst über ihn hinweg, quer durch den Kreis
      if (disc) {
        context.save();
        context.globalCompositeOperation = 'destination-out';
        context.globalAlpha = 1;
        context.beginPath();
        context.arc(disc.x * ratio, disc.y * ratio, disc.r * ratio, 0, 2 * Math.PI);
        context.fill();
        context.restore();
      }
    }
    drawStars(cam, streakFrom, focus);
    drawBlur(focus, frameTime);
    if (t < flight) frame = requestAnimationFrame(step);
    else timer = setTimeout(done, 120);
  }
  frame = requestAnimationFrame(step);

  // Zurück-Taste: Die Seite kommt evtl. aus dem Zwischenspeicher – dann wieder herstellen
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    for (const { planet, body } of planets) {
      planet.style.zIndex = '';
      Object.assign(body.style, { transform: '', transformOrigin: '', opacity: '' });
    }
    for (const { el } of content) Object.assign(el.style, { transform: '', transformOrigin: '', opacity: '' });
    for (const { el } of blurs) el.remove();
    stars.hold(false);
    for (const { svg, canvas } of boards) { canvas.remove(); svg.style.visibility = ''; }
    document.documentElement.classList.remove('is-diving');
    for (const { path, frames } of ringFrames) path.effect.setKeyframes(frames.map(({ computedOffset, transform }) => ({ offset: computedOffset, transform })));
    for (const { animation, start, rate, pinned } of clock) {
      if (pinned) animation.currentTime = start + rate * t;
      if (rate) animation.play();
    }
    window.dispatchEvent(new Event('resize'));
  }, { once: true });
  return true;
}
