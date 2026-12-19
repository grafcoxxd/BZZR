// Flug in den Ringplaneten: Die Kamera fliegt durch das Planetensystem auf den
// kleinen schwarzen Ring zu und taucht mitten durch ihn hindurch. Am Ende füllt
// das Innere des Rings das ganze Bild – dann folgt die TipIt-Seite.
//
// Echte Perspektive: Jedes Teil hat eine Tiefe (Buzzer = 1). Die Planetenbahnen
// liegen in einer geneigten Ebene – was auf dem Bildschirm weiter unten liegt, ist
// näher an der Kamera. Die Kamera fährt vor und zur Seite; jedes Teil wird pro Bild
// neu projiziert, auch jeder Punkt der Bahnlinien. Nichts wird ausgeblendet: Liegt
// etwas im Weg, macht die Kamera einen Bogen darum und es fliegt am Rand vorbei.

export const ARRIVE_KEY = 'bzzr.arrive';

// Der Flug in drei Phasen. Gemessen wird im Zoom (Logarithmus der Ringgröße): Gleiche
// Zoom-Schritte wirken gleich schnell, egal wie groß der Ring gerade ist.
// 1. Start (START_TIME): Ease-in – das Tempo steigt aus dem Stillstand auf Reisetempo.
// 2. Flug (FLY_TIME): Reisetempo; in den letzten FLY_BRAKE ms sanft abbremsen auf FLY_SLOW des Reisetempos.
// 3. Landung (LAND_TIME): Ease-out – vom Tempo am Flugende bis zum Stillstand, dann ist das Ringloch (HOLE) bildfüllend.
// Wann der Ring in Start und Flug wächst, legt FLY_LATE fest; wann die Landung abbremst, LAND_LATE.
// Wie viel Wachstum auf Flug und Landung entfällt, ergibt sich so, dass das Tempo am
// Übergang zur Landung ohne Sprung weiterläuft.
const START_TIME = 1200; // ms: Dauer des Ease-ins
const START_CURVE = 4; // Form des Ease-ins: 1 = sanft (wie ease-in-quad), 2 = deutlich (ease-in-cubic), 4 = lange langsam, dann kräftig
const FLY_TIME = 2000; // ms: Dauer der Fahrt mit Reisetempo, zu einem Ring in der Mitte des Systems (verlängert sich mit FAR)
const FLY_BRAKE = 1000; // ms: so lange vor dem Landebeginn fängt der Flug an abzubremsen (Teil von FLY_TIME; 0 = gar nicht)
const FLY_SLOW = 0.1; // Tempo am Ende des Flugs im Verhältnis zum Reisetempo: 1 = kein Abbremsen, 0.5 = halb so schnell, 0.2 = schon fast langsam
const LAND_TIME = 1600; // ms: Dauer des Ease-outs
const LAND_CURVE = 4; // Form des Ease-outs: 1 = sanft (wie ease-out-quad), 2 = deutlich (ease-out-cubic), 4 = schnell abbremsen, dann lange ausrollen
const FLY_LATE = 2; // wann der Ring in Start und Flug wächst: 0 = gleichmäßig, 1 = wie in echt (lange klein, gegen Ende schneller), 3 = noch später, dann kräftig
const LAND_LATE = 5; // wann die Landung abbremst (bei gleicher Dauer): 0 = gleich zu Beginn, 2 = erst länger schnell, dann bremsen, 5 = erst kurz vor Schluss
const FAR = 2.2; // wie stark die Entfernung die Flugphase verlängert: 0 = immer gleich lang, 1 = wie in echt (doppelt so weit, doppelt so lang)
const HOLE = 9.5 / 24; // Innenradius des Rings im Verhältnis zu seiner Breite (.p-ring: 24px, Linie 2.5px)
const TILT = 0.42; // wie in orbits.js
const DEPTH_PER_Y = Math.sqrt(1 - TILT * TILT) / TILT; // Tiefe je Pixel Höhe in der geneigten Bahnebene
const NEAR = 0.0015; // näher als das an der Kamera: schon vorbeigeflogen (am Ende ist der Ring etwa 0,005 entfernt)
const ARC_POINTS = 64;
const SAMPLES = 60; // Stützpunkte für die Planung des Wegs
const MAX_STEP = 15; // ms Flugzeit pro Bild höchstens (30 Bilder/s laufen noch in voller Geschwindigkeit)

const clamp = (x, min = 0, max = 1) => Math.min(max, Math.max(min, x));
const smooth = (x) => x * x * (3 - 2 * x);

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

/**
 * Startet den Flug und ruft danach done() auf. Liefert false, wenn kein Flug
 * möglich ist (dann normal weiterleiten). parts: [{ el, depth, body? }] –
 * Seiteninhalte mit ihrer Tiefe; body: Element, das als Hindernis zählt (sonst el).
 */
export function diveIntoRingPlanet({ parts, done }) {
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
  const focal = 2 * Math.max(...arcs.map((arc) => arc.rx)); // Abstand Kamera – Bildebene in Pixeln
  const depthAt = (y) => Math.max(0.25, 1 - ((y - middle.y) * DEPTH_PER_Y) / focal);

  // Die Planeten laufen während des Flugs ungestört weiter. Wo jeder zu welcher Zeit
  // steht, wird aus seinen Bahndaten berechnet – ohne ihn dafür anzuhalten (das ruckelte,
  // umso mehr, je schneller die Planeten liefen). Erst im ersten Bild übernimmt der Flug
  // ihre Uhr, im selben Takt.
  const T0 = document.timeline.currentTime;
  const clock = skies.flatMap((sky) => sky.getAnimations({ subtree: true }))
    .map((animation) => ({ animation, start: animation.currentTime, rate: animation.playState === 'running' ? animation.playbackRate : 0 }));
  const setClock = (t) => {
    for (const { animation, start, rate } of clock) animation.currentTime = start + rate * t;
  };

  const planets = skies.flatMap((sky) => [...sky.querySelectorAll('.planet')]).map((planet) => {
    const body = planet.firstElementChild;
    return { planet, body, base: transformOf(body) };
  });
  const visible = (planet) => getComputedStyle(planet).opacity !== '0';
  const ringEl = [...document.querySelectorAll('.sky:not([hidden]) .p-ring')].find((ring) => visible(ring.closest('.planet')));
  if (!ringEl) return false;
  const ringPlanets = new Set([...document.querySelectorAll('.sky:not([hidden]) .p-ring')].map((ring) => ring.closest('.planet')));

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
  // Ein Ring hinten auf der Bahn ist weiter weg: Der Flug dorthin dauert länger
  const stretch = clamp(depthAt(stateAt(ringOrbit, 0).y), 0.5, 2) ** FAR;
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
  const offset = { x: ringTrack[0].x - screen.x, y: ringTrack[0].y - screen.y };
  // Größe des Rings über die Zeit (1 = Start, endSize = Ende).
  // Weg: Start = Ease-in (Tempo ∝ s^START_CURVE), Flug = gleiches Tempo, Landung = Ease-out
  // (Tempo ∝ (1 − s^(1 + LAND_LATE))^LAND_CURVE). Im Start und Flug wird der Weg in Zoom
  // umgerechnet: Bei FLY_LATE = 0 gleichmäßig, bei 1 wie echte Perspektive (Größe = 1 /
  // Rest-Abstand), darüber noch später: Zoom = −ln(1 − u·(1 − e^(−late·Spanne))) / late.
  // In der Landung wächst der Zoom direkt mit dem Weg.
  const endSize = zoom;
  const totalZoom = Math.log(endSize);
  const startCurve = Math.max(0, START_CURVE);
  const landCurve = Math.max(0, LAND_CURVE);
  const flyLate = Math.max(0, FLY_LATE);
  const landPow = 1 + Math.max(0, LAND_LATE);
  const startWay = startTime / (startCurve + 1); // Weg im Start (bei Reisetempo 1)
  // Abbremsen am Flugende: Tempo = 1 − (1 − FLY_SLOW)·smooth(s); Weg darin = s − (1 − FLY_SLOW)·(s³ − s⁴/2)
  const brakeTime = clamp(FLY_BRAKE, 0, flyTime);
  const slow = clamp(FLY_SLOW, 0.01, 1);
  const cruiseTime = flyTime - brakeTime;
  const brakeWay = (x) => brakeTime * (x - (1 - slow) * (x ** 3 - x ** 4 / 2));
  const flyWay = startWay + cruiseTime + brakeWay(1); // Weg bis Landebeginn
  // Landung: Tempo (1 − s^landPow)^LAND_CURVE, als Tabelle aufsummiert (landTable[i] = Weg bis i/LAND_STEPS)
  const LAND_STEPS = 400;
  const landSpeed = (s) => (1 - s ** landPow) ** landCurve;
  const landTable = [0];
  for (let i = 1; i <= LAND_STEPS; i += 1) {
    landTable.push(landTable[i - 1] + (landSpeed((i - 1) / LAND_STEPS) + landSpeed(i / LAND_STEPS)) / (2 * LAND_STEPS));
  }
  const landArea = landTable[LAND_STEPS]; // Weg der Landung bei Anfangstempo 1 und Dauer 1
  const landShare = (x) => {
    const at = clamp(x) * LAND_STEPS;
    const i = Math.min(Math.floor(at), LAND_STEPS - 1);
    return (landTable[i] + (landTable[i + 1] - landTable[i]) * (at - i)) / landArea;
  };
  const landWay = landTime * landArea; // Weg in der Landung, bezogen auf ihr Anfangstempo
  const mapZoom = (u, late, span) => (late < 1e-6 ? u * span : -Math.log(1 - u * (1 - Math.exp(-late * span))) / late);
  const slopeEnd = (late, span) => (late < 1e-6 ? span : (Math.exp(late * span) - 1) / late); // Steigung bei u = 1
  // Zoom am Landebeginn: Wachstumstempo am Ende des Flugs = am Anfang der Landung
  let landFrom = totalZoom;
  if (landTime > 0 && flyWay > 0) {
    let low = 0;
    let high = totalZoom;
    for (let i = 0; i < 60; i += 1) {
      const mid = (low + high) / 2;
      if ((slopeEnd(flyLate, mid) * slow) / flyWay < (totalZoom - mid) / landWay) low = mid;
      else high = mid;
    }
    landFrom = (low + high) / 2;
  } else if (flyWay <= 0) {
    landFrom = 0;
  }
  const zoomAt = (t) => {
    if (t <= 0) return 0;
    if (t < startTime + flyTime) {
      const flown = t - startTime;
      let way;
      if (t < startTime) way = startWay * (t / startTime) ** (startCurve + 1);
      else if (flown < cruiseTime) way = startWay + flown;
      else way = startWay + cruiseTime + brakeWay((flown - cruiseTime) / brakeTime);
      return mapZoom(way / flyWay, flyLate, landFrom);
    }
    const x = clamp((t - startTime - flyTime) / Math.max(landTime, 1e-9));
    return landFrom + (totalZoom - landFrom) * landShare(x);
  };
  const sizeAt = (t) => (t >= flight ? endSize : Math.exp(zoomAt(t)));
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
  const cameraAt = (t, target) => {
    const depth = depthAt(target.y);
    const progress = progressAt(t);
    const z = depth * (1 - 1 / sizeAt(t)); // Größe = Abstand vorher / Abstand jetzt
    const goal = world(target, depth);
    // Grundweg: Der Ring wandert gleichmäßig von seiner Stelle in die Bildmitte
    const aim = smooth(clamp(progress / ALIGNED));
    const f = (1 - aim) * (depth - z);
    // Mitschwenken mit dem kreisenden Ring: anfangs gar nicht (die Kamera steht still, der
    // Ring zieht weiter seine Bahn), dann mit demselben langsamen Anlauf wie der Flug
    const follow = { x: (target.x - ringTrack[0].x) * f, y: (target.y - ringTrack[0].y) * f };
    const cam = { z, x: goal.x - offset.x * f - follow.x, y: goal.y - offset.y * f - follow.y, progress, depth, goal };
    // Blick: Weicht die Kamera aus, dreht sie sich so weit mit, dass der Ring auf seinem
    // ruhigen Weg zur Bildmitte bleibt – das Hindernis zieht weich unter ihr durch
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
          top: then.y + (box0.top - now.y) * k, bottom: then.y + (box0.bottom - now.y) * k
        };
        return { box, depth: depthAt((box.top + box.bottom) / 2) };
      }
    });
  }
  const content = parts.filter(({ el }) => el && el.getClientRects().length).map(({ el, depth, body }) => {
    const rect = el.getBoundingClientRect();
    const box = unionRect([body || el]);
    obstacles.push({ at: () => ({ box, depth }) });
    return { el, depth, rect, center: centerOf(rect) };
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
  for (const { box, depth } of found.sort((a, b) => a.depth - b.depth)) {
    const i = passing(depth);
    if (i < 0) continue;
    const cam = cameraAt(times[i], ringTrack[i]); // mit den bisherigen Umwegen
    const a = world({ x: box.left, y: box.top }, depth);
    const b = world({ x: box.right, y: box.bottom }, depth);
    const margin = 0.18 * Math.min(b.x - a.x, b.y - a.y) + 24 * depth;
    if (cam.x < a.x - margin || cam.x > b.x + margin || cam.y < a.y - margin || cam.y > b.y + margin) continue;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const toGoal = { x: cam.goal.x - mid.x, y: cam.goal.y - mid.y };
    const detour = { depth, progress: cam.progress, x: 0, y: 0 };
    if (Math.abs(toGoal.x) / (b.x - a.x) > Math.abs(toGoal.y) / (b.y - a.y)) {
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
    return { x: screen.x + cam.lookX + (w.x - cam.x) / distance, y: screen.y + cam.lookY + (w.y - cam.y) / distance, k: d / distance, ahead: distance > NEAR };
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

  const ringIndex = planets.findIndex(({ body }) => body === ringEl);
  document.documentElement.classList.add('is-diving');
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
    t = taken ? t + Math.min(now - previousNow, MAX_STEP) : Math.max(0, now - T0);
    previousNow = now;
    if (!taken) {
      taken = true;
      for (const { animation } of clock) animation.pause();
    }
    setClock(t);
    // Zuerst alles lesen, dann alles schreiben
    const placed = planets.map(({ planet }) => read(planet));
    // Bahnpunkt des Rings (der Ring selbst ist schon verschoben)
    const cam = cameraAt(t, placed[ringIndex]);
    const covered = coveredAt(cam);

    planets.forEach(({ body, base }, n) => {
      const p = placed[n];
      const d = depthAt(p.y);
      const q = project(cam, p, d);
      const on = q.ahead && !(covered && d > targetDepth + 0.01) && onScreen(q.x, q.y, 120 * q.k * p.scale);
      show(body, on);
      if (!on) return;
      // Im eigenen (gedrehten, verkleinerten) Koordinatensystem des Planeten verschieben
      const { a, b, c, d: e } = p.m;
      const det = a * e - b * c || 1;
      const dx = q.x - p.x;
      const dy = q.y - p.y;
      body.style.transform = `translate(${((e * dx - c * dy) / det).toFixed(2)}px, ${((a * dy - b * dx) / det).toFixed(2)}px) scale(${q.k.toFixed(4)}) ${base}`;
    });
    for (const { el, depth, rect, center } of content) {
      const q = project(cam, center, depth);
      const on = q.ahead && !(covered && depth > targetDepth + 0.01) && onScreen(q.x, q.y, Math.max(rect.width, rect.height) * q.k);
      show(el, on);
      if (!on) continue;
      const x = q.x - rect.left - q.k * (center.x - rect.left);
      const y = q.y - rect.top - q.k * (center.y - rect.top);
      el.style.transform = `translate(${x.toFixed(2)}px, ${y.toFixed(2)}px) scale(${q.k.toFixed(4)})`;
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
    }
    if (t < flight) frame = requestAnimationFrame(step);
    else timer = setTimeout(done, 120);
  }
  frame = requestAnimationFrame(step);

  // Zurück-Taste: Die Seite kommt evtl. aus dem Zwischenspeicher – dann wieder herstellen
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    for (const { body } of planets) Object.assign(body.style, { transform: '', transformOrigin: '', opacity: '' });
    for (const { el } of content) Object.assign(el.style, { transform: '', transformOrigin: '', opacity: '' });
    for (const { svg, canvas } of boards) { canvas.remove(); svg.style.visibility = ''; }
    document.documentElement.classList.remove('is-diving');
    for (const { animation, rate } of clock) if (rate) animation.play();
    window.dispatchEvent(new Event('resize'));
  }, { once: true });
  return true;
}
