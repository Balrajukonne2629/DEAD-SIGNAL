import { randomBytes, randomInt } from 'node:crypto';
import { RULES } from './config.js';

// Unambiguous alphabet: no I, L, O, 0, 1 — codes are read aloud over voice chat.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function normalizeCode(code) {
  return String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, RULES.roomCodeLength + 3);
}

export function isValidCode(code) {
  const n = normalizeCode(code);
  return n.length === RULES.roomCodeLength && [...n].every((c) => CODE_ALPHABET.includes(c));
}

export function generateRoomCode(taken = new Set()) {
  for (let attempt = 0; attempt < 64; attempt++) {
    let code = '';
    for (let i = 0; i < RULES.roomCodeLength; i++) code += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
    if (!taken.has(code)) return code;
  }
  throw new Error('unable to allocate a unique room code');
}

export function newId(prefix) {
  return `${prefix}_${randomBytes(9).toString('base64url')}`;
}

export function newToken() {
  return randomBytes(24).toString('base64url');
}

/** Deterministic, non-cryptographic seat label used in the roster. */
export function seatLabel(index) {
  return `SEAT-${String(index + 1).padStart(2, '0')}`;
}
