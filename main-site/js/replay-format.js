// How a finished game is written down, so it can be watched again, shared as a
// link and checked by the server. Only what happened is stored. The board comes
// from the seed and the score is worked out again from the moves.
//
// {
//   version: 1,
//   kind: "solo" | "race",
//   seed: "M12-BCDF-GHJK",
//   isTimed: true,
//   players: ["Ada", "Ben"],
//   boards: [{ player: 0, duration: 61250, actions: [...] }]
// }
//
// A race has one board per player.
// isTimed is false for a level dealt without a connection, which earns no
// bonus for speed.
//
// Each action is a short list, to keep links short:
//   [wait, "start", square]   wait: milliseconds since the action before
//   [wait, "move", square]
//   [wait, "undo"]
//   [wait, "hint"]

import { MOST_ACTIONS, playActions } from "./game-state.js";
import { createPuzzleFromSeed, parseSeed } from "./seed.js";

const REPLAY_VERSION = 1;
export const MOST_PLAYERS = 8;
const LONGEST_NAME = 20;
// A game left open for longer than this is no longer a game.
// Twelve hours: hours, then minutes, seconds and milliseconds.
export const LONGEST_GAME_MILLISECONDS = 12 * 60 * 60 * 1000;
// The most a link may unpack to: 256 kilobytes of 1024 bytes.
const LARGEST_LINK_BYTES = 256 * 1024;

// Whether a value is a whole number from `lowest` to `highest`.
function isWholeNumberBetween(value, lowest, highest) {
  return Number.isInteger(value) && value >= lowest && value <= highest;
}

// Tidies a player name: no hidden characters, single spaces, 20 characters.
export function tidyName(value) {
  if (typeof value !== "string") {
    return "";
  }
  // \p{C} matches invisible control characters, \s+ any run of spaces.
  const tidied = value.normalize("NFKC").replace(/\p{C}/gu, "").replace(/\s+/gu, " ").trim();
  return Array.from(tidied).slice(0, LONGEST_NAME).join("").trim();
}

// Whether an action of this kind names a square.
function hasSquare(kind) {
  return kind === "start" || kind === "move";
}

// Writes actions in their short form.
export function packActions(actions) {
  let previousTime = 0;
  return actions.map((action) => {
    const packed = [action.time - previousTime, action.kind];
    previousTime = action.time;
    if (hasSquare(action.kind)) {
      packed.push(action.square);
    }
    return packed;
  });
}

// Copies the parts of an action that belong in one, or returns null if anything
// about it is wrong. It may come from another device, so nothing is trusted.
export function readAction(kind, square, squareCount) {
  if (kind === "undo" || kind === "hint") {
    return { kind };
  }
  if (hasSquare(kind) && isWholeNumberBetween(square, 0, squareCount - 1)) {
    return { kind, square };
  }
  return null;
}

// Reads a list of short actions back, or returns null if any of them is wrong.
export function unpackActions(packedActions, squareCount) {
  if (!Array.isArray(packedActions) || packedActions.length > MOST_ACTIONS) {
    return null;
  }
  const actions = [];
  let time = 0;
  for (const packed of packedActions) {
    if (!Array.isArray(packed) || !isWholeNumberBetween(packed[0], 0, LONGEST_GAME_MILLISECONDS)) {
      return null;
    }
    const [wait, kind, square] = packed;
    time += wait;
    const action = readAction(kind, square, squareCount);
    if (action === null || time > LONGEST_GAME_MILLISECONDS) {
      return null;
    }
    actions.push({ time, ...action });
  }
  return actions;
}

// Builds a replay. `boards` is a list of { player, duration, actions } with
// actions in their long form, as GameState keeps them.
export function createReplay(kind, seedText, isTimed, players, boards) {
  return {
    version: REPLAY_VERSION,
    kind,
    seed: seedText,
    isTimed,
    players,
    boards: boards.map((board) => {
      return {
        player: board.player,
        duration: board.duration,
        actions: packActions(board.actions),
      };
    }),
  };
}

// Checks one board of a replay and plays it through once, which also proves
// every move is legal. Returns null if it is not.
function readBoard(rawBoard, playerCount, puzzle) {
  if (rawBoard === null || typeof rawBoard !== "object") {
    return null;
  }
  const { player } = rawBoard;
  if (!isWholeNumberBetween(player, 0, playerCount - 1)) {
    return null;
  }
  const actions = unpackActions(rawBoard.actions, puzzle.answerPath.length);
  if (actions === null || !isWholeNumberBetween(rawBoard.duration, 0, LONGEST_GAME_MILLISECONDS)) {
    return null;
  }
  if (actions.length > 0 && rawBoard.duration < actions[actions.length - 1].time) {
    return null;
  }
  const state = playActions(puzzle, actions);
  if (state.actions.length !== actions.length) {
    return null;
  }
  return { player, duration: rawBoard.duration, actions };
}

// Checks a replay from anywhere: a link, the server or another device.
// Returns { replay, seed, puzzle, boards } ready to watch, where `replay` holds only
// the parts that belong in one, or null if it is not a replay.
export function readReplay(rawReplay) {
  if (rawReplay === null || typeof rawReplay !== "object" || rawReplay.version !== REPLAY_VERSION) {
    return null;
  }
  const seed = parseSeed(rawReplay.seed);
  const isKnownKind = ["solo", "race"].includes(rawReplay.kind);
  if (seed === null || !isKnownKind || !Array.isArray(rawReplay.players) || !Array.isArray(rawReplay.boards)) {
    return null;
  }
  const playerCount = rawReplay.players.length;
  if (typeof rawReplay.isTimed !== "boolean") {
    return null;
  }
  if (playerCount < 1 || playerCount > MOST_PLAYERS) {
    return null;
  }
  const onlyOneBoard = rawReplay.kind !== "race";
  const boardCount = rawReplay.boards.length;
  if (boardCount < 1 || boardCount > playerCount || (onlyOneBoard && boardCount !== 1)) {
    return null;
  }

  const players = rawReplay.players.map((name, playerIndex) => {
    const tidied = tidyName(name);
    if (tidied === "") {
      return `Player ${playerIndex + 1}`;
    }
    return tidied;
  });
  const puzzle = createPuzzleFromSeed(seed);
  const boards = [];
  const playersSeen = new Set();
  for (const rawBoard of rawReplay.boards) {
    const board = readBoard(rawBoard, playerCount, puzzle);
    // Each player can only have one board.
    if (board === null || playersSeen.has(board.player)) {
      return null;
    }
    playersSeen.add(board.player);
    boards.push(board);
  }
  const replay = createReplay(rawReplay.kind, seed.text, rawReplay.isTimed, players, boards);
  return { replay, seed, puzzle, boards };
}

// Turns bytes into text that is safe inside a link (base64url).
function bytesToLinkText(bytes) {
  let characters = "";
  for (const byte of bytes) {
    characters += String.fromCharCode(byte);
  }
  return btoa(characters).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

// The reverse. Throws if the text is not base64url.
function linkTextToBytes(text) {
  const characters = atob(text.replaceAll("-", "+").replaceAll("_", "/"));
  return Uint8Array.from(characters, (character) => {
    return character.charCodeAt(0);
  });
}

// Runs bytes through a compression or decompression stream, giving up if the
// result grows past the size limit.
async function runThroughStream(bytes, stream) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const chunks = [];
  let totalLength = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    totalLength += value.length;
    if (totalLength > LARGEST_LINK_BYTES) {
      await reader.cancel();
      throw new Error("Too large");
    }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

// Packs a whole replay into link text, for sharing without the server.
// The first letter says how it was written: "z" compressed, "j" plain JSON for
// browsers that cannot compress.
export async function replayToLinkText(replay) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(replay));
  if (typeof CompressionStream === "function") {
    const compressed = await runThroughStream(jsonBytes, new CompressionStream("deflate-raw"));
    return `z${bytesToLinkText(compressed)}`;
  }
  return `j${bytesToLinkText(jsonBytes)}`;
}

// Reads link text back into what readReplay returns, or null if it is damaged.
export async function linkTextToReplay(linkText) {
  try {
    let bytes = linkTextToBytes(linkText.slice(1));
    if (linkText.startsWith("z")) {
      bytes = await runThroughStream(bytes, new DecompressionStream("deflate-raw"));
    } else if (!linkText.startsWith("j") || bytes.length > LARGEST_LINK_BYTES) {
      return null;
    }
    return readReplay(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    return null;
  }
}
