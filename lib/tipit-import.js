'use strict';

// Liest TipIt-Sets aus einer einfachen Textdatei:
//
//   Begriff: Kolosseum
//   Name: Antikes Rom              (freiwillig, für alle sichtbar)
//   Bonus: Steht heute noch mitten in Rom
//   1. Lage: Am Ende des Forum Romanum
//   2. Größe: Platz für etwa 50.000 Menschen
//   …
//   10. Spitzname: Amphitheatrum Flavium
//
// Jedes Set beginnt mit „Begriff:“ (oder „Name:“, „Set:“ geht auch). Die Nummer eines Hinweises ist zugleich sein
// Preis. Leere Zeilen und Zeilen, die mit # beginnen, werden ignoriert.
// Fehlerhafte Sets werden mit Zeilennummer gemeldet und nicht übernommen.

const { RULES, LIMITS } = require('./config');
const { cleanText } = require('./validate');

const HINT_LINE = /^(\d{1,2})\s*[.)]\s*(.*)$/;
const KEY_LINE = /^(set|name|begriff|bonus)\s*:\s*(.*)$/i;
const FIELDS = { set: 'name', name: 'name', begriff: 'targetTerm', bonus: 'bonusHintText' };

function parseTipitSets(rawText) {
  if (typeof rawText !== 'string') return { sets: [], errors: [{ line: 0, set: '', message: 'Die Datei konnte nicht gelesen werden.' }] };
  const lines = rawText.replace(/^﻿/, '').split(/\r\n|\r|\n/);
  const sets = [];
  const errors = [];
  let current = null;

  const finish = () => {
    if (!current) return;
    const problems = current.problems;
    if (!current.targetTerm) problems.push({ line: current.line, message: '„Begriff:“ fehlt.' });
    const missing = [];
    for (let number = 1; number <= RULES.TIPIT_HINTS_PER_ROUND; number += 1) if (!current.hints[number - 1]) missing.push(number);
    if (missing.length) {
      problems.push({ line: current.line, message: missing.length === 1 ? `Hinweis ${missing[0]} fehlt.` : `Hinweise ${missing.join(', ')} fehlen.` });
    }
    if (problems.length) {
      for (const problem of problems) errors.push({ ...problem, set: current.name || current.targetTerm });
    } else {
      sets.push({
        name: current.name,
        targetTerm: current.targetTerm,
        bonusHintText: current.bonusHintText,
        hints: current.hints.map((hint, index) => ({ ...hint, cost: index + 1 }))
      });
    }
    current = null;
  };

  // Prüft Länge und unerlaubte Zeichen; meldet zu lange Texte, statt sie stillschweigend zu kürzen.
  const take = (value, max, what, lineNumber) => {
    const cleaned = cleanText(value, Number.MAX_SAFE_INTEGER) || '';
    if (cleaned.length > max) {
      current.problems.push({ line: lineNumber, message: `${what} ist zu lang (höchstens ${max} Zeichen).` });
      return cleaned.slice(0, max);
    }
    return cleaned;
  };

  lines.forEach((rawLine, i) => {
    const lineNumber = i + 1;
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) return;

    const key = line.match(KEY_LINE);
    if (key) {
      const field = FIELDS[key[1].toLowerCase()];
      // „Begriff:“ und „Name:“ beginnen ein neues Set, sobald das aktuelle
      // dieses Feld schon hat oder bereits Hinweise enthält.
      const startsSet = field !== 'bonusHintText' && (!current || current[field] || current.hints.length > 0);
      if (startsSet) {
        finish();
        current = { line: lineNumber, name: '', targetTerm: '', bonusHintText: '', hints: [], problems: [] };
      } else if (!current) {
        errors.push({ line: lineNumber, set: '', message: 'Vor dieser Zeile fehlt „Begriff:“.' });
        return;
      } else if (current[field]) {
        current.problems.push({ line: lineNumber, message: '„Bonus:“ steht doppelt.' });
      }
      const limits = { name: [LIMITS.ROUND_NAME, 'Der Name'], targetTerm: [LIMITS.TARGET_TERM, 'Der Begriff'], bonusHintText: [LIMITS.BONUS_TEXT, 'Der Bonus'] };
      current[field] = take(key[2], limits[field][0], limits[field][1], lineNumber);
      return;
    }
    if (!current) {
      errors.push({ line: lineNumber, set: '', message: 'Vor dieser Zeile fehlt „Begriff:“.' });
      return;
    }
    const hint = line.match(HINT_LINE);
    if (hint) {
      const number = Number(hint[1]);
      if (number < 1 || number > RULES.TIPIT_HINTS_PER_ROUND) {
        current.problems.push({ line: lineNumber, message: `Es gibt nur die Hinweise 1 bis ${RULES.TIPIT_HINTS_PER_ROUND}.` });
        return;
      }
      if (current.hints[number - 1]) {
        current.problems.push({ line: lineNumber, message: `Hinweis ${number} steht doppelt.` });
        return;
      }
      const colon = hint[2].indexOf(':');
      if (colon === -1) {
        current.problems.push({ line: lineNumber, message: `Bei Hinweis ${number} fehlt der Doppelpunkt zwischen Titel und Text.` });
        return;
      }
      const title = take(hint[2].slice(0, colon), LIMITS.HINT_TITLE, `Der Titel von Hinweis ${number}`, lineNumber);
      const text = take(hint[2].slice(colon + 1), LIMITS.HINT_TEXT, `Der Text von Hinweis ${number}`, lineNumber);
      current.hints[number - 1] = { title: title || `Hinweis ${number}`, text };
      return;
    }
    current.problems.push({ line: lineNumber, message: 'Diese Zeile wurde nicht verstanden.' });
  });
  finish();

  if (!sets.length && !errors.length) errors.push({ line: 0, set: '', message: 'In der Datei wurde kein Set gefunden.' });
  return { sets, errors };
}

module.exports = { parseTipitSets };
