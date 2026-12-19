// Planeten auf geneigten Umlaufbahnen um einen Mittelpunkt (den Buzzer als "Sonne").
// Blick leicht von oben: oben = hinten (deutlich kleiner, hinter der Sonne),
// unten = vorne (deutlich größer, vor der Sonne).
//
// Die Bahnen werden einmal als Animation berechnet und laufen dann auf der
// Grafikkarte – ohne JavaScript pro Bild. So bleiben sie auch dann glatt, wenn
// die Seite gerade etwas anderes tut. Jeder Planet liegt doppelt vor: einmal in
// der Ebene hinter und einmal in der Ebene vor der Sonne; zu sehen ist immer nur
// einer. Bei "Bewegung reduzieren" stehen alle still, bis jemand am Regler dreht.

import { storage } from './common.js';
import { startShootingStars } from './shooting-star.js';

const TILT = 0.42; // Höhe der Bahn-Ellipse im Verhältnis zur Breite
const SIZE_MEAN = 0.82; // Größe auf halber Strecke, links und rechts außen
const SIZE_SWING = 0.55; // hinten 55 % kleiner, vorne 55 % größer als der Mittelwert
const STEPS = 90; // Stützpunkte je halbem Umlauf
// Unsichtbar kleine Drehung in Grad: Firefox rastet ungedrehte Flächen auf ganze
// Pixel ein, Lage und Größe springen dann sichtbar. Nicht entfernen.
const TURN = 0.5;

// Mond des Riesen: kreist in derselben Ebene wie die Planeten, aber im Uhrzeigersinn
const MOON = { rx: 140, ry: 140 * TILT, period: 46, phase: 0.1, size: 0.9, swing: 0.2, direction: 'reverse' };

// period = Sekunden je Umlauf: außen deutlich langsamer als innen
const PLANETS = [
  { rx: 300, period: 42, phase: 0.10, html: '<span class="p-ball p-red" style="width:22px;height:22px"></span>' },
  { rx: 470, period: 75, phase: 0.55, html: '<span class="p-ball p-blue" style="width:56px;height:56px"></span>' },
  { rx: 470, period: 75, phase: 0.05, html: '<span class="p-ball p-ring" style="width:24px;height:24px"></span>' },
  { rx: 680, period: 130, phase: 0.80, html: '<span class="ringed"><span class="rings back"><i></i><i></i></span><span class="ball"></span><span class="rings front"><i></i><i></i></span></span>' },
  { rx: 680, period: 130, phase: 0.30, html: '<span class="p-ball p-dots" style="width:86px;height:86px"></span>' },
  { rx: 900, period: 210, phase: 0.65, moon: true, html: '<span class="giant"><span class="moon" data-half="back"></span><span class="p-ball p-giant"></span><span class="moon" data-half="front"></span></span>' }
];

const SPEED_KEY = 'bzzr.planetSpeed'; // 0 = Stillstand, 1 = normal, 2 = doppelt

/** Vom Spieler gewählte Geschwindigkeit oder null, wenn er nie am Regler war. */
function savedSpeed() {
  const value = storage.get(SPEED_KEY);
  const speed = Number(value);
  return value !== null && value !== '' && speed >= 0 && speed <= 2 ? speed : null;
}

/**
 * Stützpunkte für einen Umlauf gegen den Uhrzeigersinn. Die erste Hälfte liegt
 * hinten, die zweite vorne. In der unsichtbaren Hälfte ruht die Kopie – so kennt
 * der Browser die größte sichtbare Größe und zeichnet sie scharf.
 */
function orbitFrames(half, { rx, ry, size, swing }) {
  const first = half === 'back' ? 0 : 0.5;
  const frames = [];
  for (let i = 0; i <= STEPS; i += 1) {
    const progress = first + i / STEPS / 2;
    const angle = -progress * Math.PI * 2;
    const x = Math.cos(angle) * rx;
    const y = Math.sin(angle) * ry;
    const scale = size * (1 + swing * Math.sin(angle));
    frames.push({ offset: progress, transform: `translate3d(${x.toFixed(3)}px, ${y.toFixed(3)}px, 0) rotate(${TURN}deg) scale(${scale.toFixed(5)})` });
  }
  if (half === 'back') frames.push({ offset: 1, transform: frames[STEPS].transform });
  else frames.unshift({ offset: 0, transform: frames[0].transform });
  return frames;
}

function startOrbit(el, half, shape, period, phase) {
  const timing = { duration: period * 1000, iterations: Infinity, direction: shape.direction || 'normal' };
  const visible = half === 'back' ? [1, 0] : [0, 1];
  const animations = [
    el.animate(orbitFrames(half, shape), timing),
    el.animate([
      { offset: 0, opacity: visible[0], easing: 'step-end' },
      { offset: 0.5, opacity: visible[1], easing: 'step-end' },
      { offset: 1, opacity: visible[1] }
    ], timing),
    // Die gerade versteckte Hälfte darf auch keine Klicks abfangen (klickbarer Ringplanet)
    el.animate([
      { offset: 0, visibility: visible[0] ? 'visible' : 'hidden', easing: 'step-end' },
      { offset: 0.5, visibility: visible[1] ? 'visible' : 'hidden', easing: 'step-end' },
      { offset: 1, visibility: visible[1] ? 'visible' : 'hidden' }
    ], timing)
  ];
  for (const animation of animations) animation.currentTime = phase * period * 1000;
  return animations;
}

function createLayer(className) {
  const layer = document.createElement('div');
  layer.className = `sky ${className}`;
  layer.setAttribute('aria-hidden', 'true');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const center = document.createElement('div');
  center.className = 'sky-center';
  layer.append(svg, center);
  document.body.prepend(layer);
  return { layer, svg, center };
}

function arcPath(cx, cy, rx, ry, sweep) {
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', `M${cx + rx} ${cy} A${rx} ${ry} 0 0 ${sweep} ${cx - rx} ${cy}`);
  return path;
}

const describe = (speed) => (speed === 0 ? 'Stillstand' : `${Math.round(speed * 100)} Prozent`);

/** Startet das Planetensystem. anchor(element) legt fest, worum die Planeten kreisen. */
export function createOrbits() {
  const sides = { back: createLayer('sky-back'), front: createLayer('sky-front') };
  const radii = [...new Set(PLANETS.map((planet) => planet.rx))];
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const orbits = []; // { half, rx, path } – path ist die Animation der Bahn
  const animations = [];
  let anchorEl = null;
  let drawn = '';
  let drawnScale = 0;
  let middle = null; // gezeichneter Mittelpunkt { x, y }
  let glides = []; // laufende Fahrt des ganzen Systems zu einem neuen Mittelpunkt
  let held = false; // beim Flug zu TipIt: nicht neu ausrichten

  const shapeOf = (rx, scale) => ({ rx: rx * scale, ry: rx * scale * TILT, size: scale * SIZE_MEAN, swing: SIZE_SWING });

  function build(scale) {
    for (const planet of PLANETS) {
      for (const half of ['back', 'front']) {
        const el = document.createElement('div');
        el.className = 'planet';
        el.innerHTML = planet.html; // feste, eigene Markup-Bausteine – keine Nutzerdaten
        sides[half].center.append(el);
        const started = startOrbit(el, half, shapeOf(planet.rx, scale), planet.period, planet.phase);
        orbits.push({ half, rx: planet.rx, path: started[0] });
        animations.push(...started);
        if (planet.moon) {
          for (const moon of el.querySelectorAll('.moon')) {
            animations.push(...startOrbit(moon, moon.dataset.half, MOON, MOON.period, MOON.phase));
          }
        }
      }
    }
    sync();
  }

  /** Verschiebung, um die das System gerade noch neben seinem Ziel liegt. */
  function glideOffset() {
    if (!glides.some((glide) => glide.playState === 'running')) return null;
    const { m41, m42 } = new DOMMatrix(getComputedStyle(sides.back.center).transform);
    return { x: m41, y: m42 };
  }

  /** Lässt das bereits am Ziel gezeichnete System von (x, y) daneben dorthin fahren. */
  function glideFrom(x, y, timing) {
    for (const glide of glides) glide.cancel();
    const frames = [{ transform: `translate(${x}px, ${y}px)` }, { transform: 'translate(0, 0)' }];
    glides = Object.values(sides).flatMap(({ svg, center }) => [svg, center])
      .map((el) => el.animate(frames, { fill: 'backwards', ...timing }));
  }

  function measure(glideTiming = null) {
    if (held) return;
    const visible = Boolean(anchorEl && anchorEl.isConnected && anchorEl.getClientRects().length);
    sides.back.layer.hidden = !visible;
    sides.front.layer.hidden = !visible;
    if (!visible) return;

    const rect = anchorEl.getBoundingClientRect();
    const cx = Math.round(rect.left + rect.width / 2);
    const cy = Math.round(rect.top + rect.height / 2);
    const scale = Math.min(1, Math.max(0.42, window.innerWidth / 1440));
    const key = `${cx} ${cy} ${scale}`;
    if (key === drawn) return;
    drawn = key;
    const before = middle;
    const offset = glideOffset();
    middle = { x: cx, y: cy };

    Object.values(sides).forEach(({ svg, center }, sweep) => {
      svg.replaceChildren(...radii.map((r) => arcPath(cx, cy, r * scale, r * scale * TILT, sweep)));
      center.style.left = `${cx}px`;
      center.style.top = `${cy}px`;
    });
    if (!orbits.length) build(scale);
    else if (scale !== drawnScale) {
      for (const { half, rx, path } of orbits) path.effect.setKeyframes(orbitFrames(half, shapeOf(rx, scale)));
    }
    drawnScale = scale;

    // Verschiebt sich das Ziel während der Fahrt, geht es von der aktuellen Stelle aus weiter
    const timing = glideTiming || (offset && { duration: 400, easing: 'ease-out' });
    if (before && timing) {
      glideFrom(before.x + (offset ? offset.x : 0) - cx, before.y + (offset ? offset.y : 0) - cy, timing);
    }
  }

  const currentSpeed = () => savedSpeed() ?? (reduceMotion.matches ? 0 : 1);

  function sync() {
    const speed = currentSpeed();
    for (const animation of animations) {
      if (speed === 0) {
        animation.pause();
      } else {
        animation.updatePlaybackRate(speed); // wechselt ohne Sprung an derselben Stelle
        animation.play();
      }
    }
  }

  // Stehen die Planeten still, bleibt auch der Himmel ruhig
  startShootingStars(sides.back.layer, () => currentSpeed() > 0);

  new ResizeObserver(() => measure()).observe(document.body);
  window.addEventListener('resize', () => measure());
  reduceMotion.addEventListener('change', sync);
  if (document.fonts) document.fonts.ready.then(() => measure());

  return {
    /** Mit glideTiming (WAAPI-Zeitangaben) fährt das System hinüber, statt zu springen. */
    anchor(element, glideTiming = null) {
      anchorEl = element;
      measure(glideTiming);
    },
    refresh: () => measure(),
    /** Hält das System an seinem Platz fest, auch wenn sich Fenster oder Buzzer verändern. */
    hold(value) {
      held = value;
      if (!held) measure();
    },
    /** Verbindet einen Schieberegler mit der Geschwindigkeit. */
    bindSpeed(slider) {
      const show = () => {
        slider.value = currentSpeed();
        slider.setAttribute('aria-valuetext', describe(currentSpeed()));
      };
      slider.addEventListener('input', () => {
        storage.set(SPEED_KEY, slider.value);
        show();
        sync();
      });
      reduceMotion.addEventListener('change', show);
      show();
    }
  };
}
