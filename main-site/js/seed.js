// Seeds: short codes such as "M12-BCDF-GHJK" that always make the same board.
// The front says the difficulty (E, M or H) and the level, which decide how big
// the board is. The eight characters after it choose the puzzle.

import { DIFFICULTIES, getDifficulty, getLevelBoardSize, isLevel } from "./levels.js";
import { createPuzzle } from "./puzzle.js";

// No vowels, so a seed cannot spell a word, and no 0, O, 1 or I to mix up.
const SEED_ALPHABET = "BCDFGHJKLMNPQRSTVWXYZ23456789";
const SEED_LENGTH = 8;
// A written seed splits its letters into two groups of this many.
const LETTERS_PER_GROUP = 4;
// Longer text than this is not worth reading as a seed.
const LONGEST_SEED_INPUT = 40;
// How many values one byte can have.
const BYTE_VALUES = 256;

// The starting value and multiplier that define the 32-bit FNV-1a hash.
const FNV_START = 2166136261;
const FNV_MULTIPLIER = 16777619;
// What mulberry32 adds to its state for every number.
const MULBERRY_STEP = 0x6d2b79f5;
// One more than the largest 32-bit number, to scale a number to below 1.
const TWO_TO_THE_32 = 4294967296;

// A new random seed, as text, for a level of this difficulty.
export function createSeed(difficultyId, level) {
  // Random bytes at or above this limit are skipped, or some letters would
  // come up more often than others.
  const fairLimit = BYTE_VALUES - (BYTE_VALUES % SEED_ALPHABET.length);
  let letters = "";
  while (letters.length < SEED_LENGTH) {
    const [randomByte] = crypto.getRandomValues(new Uint8Array(1));
    if (randomByte < fairLimit) {
      letters += SEED_ALPHABET[randomByte % SEED_ALPHABET.length];
    }
  }
  return formatSeed(getDifficulty(difficultyId), level, letters);
}

// Writes a seed the way it is shown: "M12-BCDF-GHJK".
function formatSeed(difficulty, level, letters) {
  const firstGroup = letters.slice(0, LETTERS_PER_GROUP);
  const secondGroup = letters.slice(LETTERS_PER_GROUP);
  return `${difficulty.letter}${level}-${firstGroup}-${secondGroup}`;
}

// Reads a seed somebody typed or pasted. Spaces, dashes and small letters are
// all fine. Returns { text, difficulty, level, boardSize }, where difficulty is
// an id such as "medium", or null when it is not a seed.
export function parseSeed(input) {
  if (typeof input !== "string" || input.length > LONGEST_SEED_INPUT) {
    return null;
  }
  // Keep only letters and digits. The last eight are always the puzzle, so the
  // level's digits never run into them.
  const cleaned = input.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const letters = cleaned.slice(-SEED_LENGTH);
  const levelText = cleaned.slice(1, -SEED_LENGTH);
  const level = Number(levelText);
  const difficulty = DIFFICULTIES.find((choice) => {
    return choice.letter === cleaned[0];
  });
  // Written back and compared, so "007" and "1E3" are not levels.
  if (letters.length !== SEED_LENGTH || difficulty === undefined || !isLevel(level) || String(level) !== levelText) {
    return null;
  }
  for (const letter of letters) {
    if (!SEED_ALPHABET.includes(letter)) {
      return null;
    }
  }
  return {
    text: formatSeed(difficulty, level, letters),
    difficulty: difficulty.id,
    level,
    boardSize: getLevelBoardSize(difficulty.id, level),
  };
}

// Turns text into a repeatable random number source. The same text always
// gives the same numbers, in every browser and on the server.
// The text becomes one 32-bit number (the FNV-1a hash), which then drives the
// well-known "mulberry32" generator. Both need bit operations to stay exact.
function createSeededRandom(text) {
  let state = FNV_START;
  for (const character of text) {
    state = Math.imul(state ^ character.charCodeAt(0), FNV_MULTIPLIER);
  }
  // Moves the state on and returns the next number, from 0 up to 1.
  return () => {
    // "| 0" keeps the state a 32-bit whole number.
    state = (state + MULBERRY_STEP) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / TWO_TO_THE_32;
  };
}

// The last puzzle made. The same one is often wanted again straight away, for
// the replay of a game that has just ended.
let latestPuzzle = null;
let latestSeedText = "";

// The puzzle a seed stands for. `seed` is what parseSeed returned.
export function createPuzzleFromSeed(seed) {
  if (seed.text !== latestSeedText) {
    latestPuzzle = createPuzzle(seed.boardSize, createSeededRandom(seed.text));
    latestSeedText = seed.text;
  }
  return latestPuzzle;
}
