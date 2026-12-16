// EFT fit text -> structured lines. Pure: no DB. Names are resolved against
// the SDE in resolve.ts. The format is the in-game "Copy to clipboard":
//
//   [Rifter, My Rifter]
//   Damage Control II
//   [Empty Low slot]
//
//   200mm AutoCannon II, Republic Fleet EMP S
//   Small Shield Booster II /OFFLINE
//
//   Hornet EC-300 x5
//
// Racks are separated by blank lines; a module may carry its loaded charge
// after ", "; drones and cargo end in "xN". Pyfa adds mutated-module refs
// ("Gyrostabilizer II [1]") and a trailing block per mutation ("[1] Name"
// then indented lines), which are skipped.
//
// No regular expressions on user input: plain string operations only, so
// there is nothing to backtrack.

export const MAX_EFT_CHARS = 20_000;
export const MAX_EFT_LINES = 500;
export const MAX_LINE_CHARS = 400;
const MAX_QTY = 1_000_000_000;

export interface EftLine {
  lineNo: number;     // 1-based, in the text as given
  section: number;    // 0-based rack/section index (blank-line separated)
  name: string;       // as written, maybe "Module, Charge" (split in resolve.ts)
  qty: number;
  /** Written with an "xN" quantity: a drone bay or cargo line, not fitted. */
  stacked: boolean;
  offline: boolean;
}

export interface EftProblem {
  lineNo: number;
  text: string;
  reason: 'too_long' | 'bad_header' | 'bad_quantity';
}

export type { SlotKind } from '../sde/parse.js';
import type { SlotKind } from '../sde/parse.js';

/** Copies of one fitted line that get a module each ("Module x3" fitted = 3); more is a paste error. */
export const MAX_FITTED_COPIES = 20;

/**
 * The keys of a fitted line's modules, "<EFT line>.<copy>": the slot layout,
 * the stats and the module states in the page address all name modules so.
 */
export function moduleKeys(line: Pick<EftLine, 'lineNo' | 'qty'>): string[] {
  return Array.from({ length: Math.min(line.qty, MAX_FITTED_COPIES) }, (_, k) => `${line.lineNo}.${k}`);
}

export interface EftParsed {
  shipName: string;
  fitName: string;
  lines: EftLine[];
  problems: EftProblem[];
  /** "[Empty Med slot]" lines, kept so a slot layout can show them in place. */
  empties: { lineNo: number; kind: SlotKind }[];
}

const EMPTY_KINDS: Record<string, SlotKind> = {
  high: 'high', med: 'mid', medium: 'mid', mid: 'mid', low: 'low', rig: 'rig', subsystem: 'subsystem',
};

export class EftError extends Error {
  constructor(public code: 'empty' | 'too_large' | 'no_header') {
    super(code);
  }
}

const isDigits = (s: string) => s.length > 0 && [...s].every((c) => c >= '0' && c <= '9');
const isBlank = (s: string) => s.trim() === '';
const startsIndented = (s: string) => s.length > 0 && (s[0] === ' ' || s[0] === '\t');

// "[12] Name" -> true (start of a pyfa mutation block).
function isMutationHeader(line: string): boolean {
  if (line[0] !== '[') return false;
  const close = line.indexOf(']');
  return close > 1 && isDigits(line.slice(1, close)) && line[close + 1] === ' ';
}

// "Name [12]" -> "Name".
function stripMutationRef(s: string): string {
  if (!s.endsWith(']')) return s;
  const open = s.lastIndexOf(' [');
  return open > 0 && isDigits(s.slice(open + 2, -1)) ? s.slice(0, open).trimEnd() : s;
}

function isEmptySlot(s: string): boolean {
  const l = s.toLowerCase();
  return l.startsWith('[empty ') && l.endsWith(' slot]');
}

export function parseEft(text: string): EftParsed {
  if (typeof text !== 'string' || isBlank(text)) throw new EftError('empty');
  if (text.length > MAX_EFT_CHARS) throw new EftError('too_large');
  const raw = text.replace(/^﻿/, '').split('\n').map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l));
  if (raw.length > MAX_EFT_LINES) throw new EftError('too_large');

  // Header: the first non-blank line, "[Ship, Fit name]".
  let i = 0;
  while (i < raw.length && isBlank(raw[i])) i++;
  const header = raw[i]?.trim() ?? '';
  if (!header.startsWith('[') || !header.endsWith(']') || header.length > MAX_LINE_CHARS) throw new EftError('no_header');
  const inner = header.slice(1, -1);
  const comma = inner.indexOf(',');
  const shipName = (comma === -1 ? inner : inner.slice(0, comma)).trim();
  const fitName = comma === -1 ? '' : inner.slice(comma + 1).trim();
  if (!shipName) throw new EftError('no_header');

  const lines: EftLine[] = [];
  const problems: EftProblem[] = [];
  const empties: EftParsed['empties'] = [];
  let section = 0;
  let sawContent = false;
  let inMutation = false;

  for (i = i + 1; i < raw.length; i++) {
    const lineNo = i + 1;
    const rawLine = raw[i];
    if (isBlank(rawLine)) {
      if (sawContent) { section++; sawContent = false; }
      inMutation = false;
      continue;
    }
    if (inMutation && startsIndented(rawLine)) continue;
    inMutation = false;

    let s = rawLine.trim();
    if (s.length > MAX_LINE_CHARS) {
      problems.push({ lineNo, text: s.slice(0, 80), reason: 'too_long' });
      continue;
    }
    if (isMutationHeader(s)) { inMutation = true; continue; }
    sawContent = true;
    if (isEmptySlot(s)) {
      const kind = EMPTY_KINDS[s.slice('[empty '.length, -' slot]'.length).trim().toLowerCase()];
      if (kind) empties.push({ lineNo, kind });
      continue;
    }
    if (s.startsWith('[')) {
      // A second "[Ship, Fit]" (two fits pasted at once) or other bracket line.
      problems.push({ lineNo, text: s, reason: 'bad_header' });
      continue;
    }

    let offline = false;
    if (s.toUpperCase().endsWith('/OFFLINE')) {
      offline = true;
      s = s.slice(0, -'/OFFLINE'.length).trimEnd();
    }
    s = stripMutationRef(s);

    let qty = 1;
    let stacked = false;
    const sp = s.lastIndexOf(' ');
    const last = sp === -1 ? '' : s.slice(sp + 1);
    if (last.length > 1 && (last[0] === 'x' || last[0] === 'X') && isDigits(last.slice(1))) {
      qty = Number(last.slice(1));
      if (!(qty >= 1 && qty <= MAX_QTY)) {
        problems.push({ lineNo, text: s, reason: 'bad_quantity' });
        continue;
      }
      s = s.slice(0, sp).trimEnd();
      stacked = true;
    }
    if (!s) continue;
    lines.push({ lineNo, section, name: s, qty, stacked, offline });
  }

  return { shipName, fitName, lines, problems, empties };
}
