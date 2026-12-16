// Jeder Spieler bekommt ein Druck-Zeichen (Form + Farbe), abgeleitet aus seiner
// vom Server vergebenen Farbe. So bleibt das Zeichen über Seiten und Neuladen gleich.
import { h } from './common.js';

const MARKS = {
  '#FCD34D': ['half', 'yellow'],
  '#4ADE80': ['tri', 'ink'],
  '#6EE7B7': ['quarter', 'blue'],
  '#A78BFA': ['diamond', 'red'],
  '#F87171': ['circle', 'red'],
  '#38BDF8': ['square', 'blue'],
  '#FB923C': ['tri', 'red'],
  '#2DD4BF': ['square', 'yellow'],
  '#9CA3AF': ['quarter', 'ink']
};
const FALLBACK_SHAPES = ['circle', 'square', 'tri', 'half', 'diamond', 'quarter'];
const FALLBACK_COLORS = ['red', 'blue', 'yellow', 'ink'];

export function markFor(color) {
  const known = MARKS[String(color || '').toUpperCase()];
  if (known) return known;
  let hash = 0;
  for (const char of String(color || '')) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return [FALLBACK_SHAPES[hash % FALLBACK_SHAPES.length], FALLBACK_COLORS[hash % FALLBACK_COLORS.length]];
}

export function playerMark(color) {
  const [shape, tint] = markFor(color);
  return h('span', { class: `shape s-${shape} c-${tint}`, 'aria-hidden': 'true' });
}
