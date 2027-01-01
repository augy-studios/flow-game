// Checks the rules: levels, seeds, moves, hints, scores and replays.
// Run with: node scripts/test-game.mjs

import assert from "node:assert/strict";
import { test } from "node:test";
import { GameState } from "../main-site/js/game-state.js";
import { getLevelBoardSize } from "../main-site/js/levels.js";
import { findAnswers } from "../main-site/js/puzzle.js";
import { createReplay, linkTextToReplay, readReplay, replayToLinkText } from "../main-site/js/replay-format.js";
import { calculateScore } from "../main-site/js/score.js";
import { createPuzzleFromSeed, createSeed, parseSeed } from "../main-site/js/seed.js";

// An easy level 1 board with no walls. Its numbers are on squares 10, 20, 9,
// 12, 1 and 18, and its answer begins 10, 15, 20, 21, 22, 23.
const EASY_SEED = "E1-BCDF-GHJK";

// A new board of the easy level 1 puzzle.
function createEasyState() {
  return new GameState(createPuzzleFromSeed(parseSeed(EASY_SEED)));
}

// Draws one stroke over the squares in turn, every one of which must be
// allowed. `time` is when the first square is reached, and each of the rest
// comes `gap` later.
function drawStroke(state, squares, time, gap = 100) {
  squares.forEach((square, squareIndex) => {
    let kind = "move";
    if (squareIndex === 0) {
      kind = "start";
    }
    assert.equal(state.applyAction({ time: time + squareIndex * gap, kind, square }), true, `square ${square}`);
  });
}

// Draws a board's answer in one stroke, one square every `gap` milliseconds,
// after taking any hints asked for.
function solveBoard(puzzle, gap, hintCount = 0) {
  const state = new GameState(puzzle);
  for (let hintIndex = 0; hintIndex < hintCount; hintIndex += 1) {
    state.applyAction({ time: 0, kind: "hint" });
  }
  drawStroke(state, puzzle.answerPath.slice(1), gap, gap);
  assert.equal(state.isSolved, true);
  return { state, time: (puzzle.answerPath.length - 1) * gap };
}

// A small board made by hand, for the rules alone. It is 3 squares along each
// side, with number 1 at the top left, number 2 in the middle and number 3 at
// the bottom right, and a wall between the top left square and the one below.
//   0 1 2
//   3 4 5
//   6 7 8
function createSmallState() {
  return new GameState({
    boardSize: 3,
    numberSquares: [0, 4, 8],
    walls: [[0, 3]],
    neighbours: [[1], [2, 4, 0], [5, 1], [4, 6], [1, 5, 7, 3], [2, 8, 4], [3, 7], [4, 8, 6], [5, 7]],
    answerPath: [0, 1, 2, 5, 4, 3, 6, 7, 8],
  });
}

test("boards grow with the level and stop at the largest", () => {
  const expected = { easy: [5, 5, 6, 6, 6], medium: [6, 6, 7, 7, 7], hard: [7, 7, 8, 8, 8] };
  for (const [difficultyId, sizes] of Object.entries(expected)) {
    const found = [1, 5, 6, 11, 99999].map((level) => {
      return getLevelBoardSize(difficultyId, level);
    });
    assert.deepEqual(found, sizes, difficultyId);
  }
});

test("seeds are read however they are typed, and bad ones are refused", () => {
  const seed = parseSeed(" m12 bcdf 2345 ");
  assert.deepEqual(seed, { text: "M12-BCDF-2345", difficulty: "medium", level: 12, boardSize: 7 });
  const badSeeds = [
    "", "BCDFGHJK", "M-BCDF-GHJK", "M0-BCDF-GHJK", "M07-BCDF-GHJK", "X1-BCDF-GHJK", "M1-ABCD-GHJK",
    "M100000-BCDF-GHJK", null,
  ];
  for (const badSeed of badSeeds) {
    assert.equal(parseSeed(badSeed), null, String(badSeed));
  }
});

test("a seed always makes the same board, with exactly one answer", () => {
  for (const difficultyId of ["easy", "medium", "hard"]) {
    for (const level of [1, 6]) {
      const seed = parseSeed(createSeed(difficultyId, level));
      const puzzle = createPuzzleFromSeed(seed);
      assert.equal(puzzle.boardSize, seed.boardSize);
      assert.equal(findAnswers(puzzle, 2).length, 1, seed.text);
      // The last puzzle is kept, so another one is made in between.
      createPuzzleFromSeed(parseSeed(EASY_SEED));
      const remade = createPuzzleFromSeed(seed);
      assert.notEqual(remade, puzzle);
      assert.deepEqual(remade, puzzle);
    }
  }
});

// Written down once. If this fails, every seed already shared is broken.
test("old seeds still make the board they used to", () => {
  const easyPuzzle = createPuzzleFromSeed(parseSeed(EASY_SEED));
  assert.deepEqual(easyPuzzle.numberSquares, [10, 20, 9, 12, 1, 18]);
  assert.deepEqual(easyPuzzle.walls, []);
  assert.deepEqual(easyPuzzle.answerPath, [
    10, 15, 20, 21, 22, 23, 24, 19, 14, 9, 4, 3, 8, 13, 12, 7, 2, 1, 0, 5, 6, 11, 16, 17, 18,
  ]);

  const hardPuzzle = createPuzzleFromSeed(parseSeed("H6-BCDF-GHJK"));
  assert.deepEqual(hardPuzzle.numberSquares, [63, 47, 14, 4, 43, 51, 58, 56, 2, 35, 18, 33]);
  assert.deepEqual(hardPuzzle.walls, [[47, 55], [53, 61], [37, 45], [42, 50], [21, 22], [22, 23], [1, 9], [38, 39]]);
  assert.deepEqual(hardPuzzle.answerPath, [
    63, 55, 54, 62, 61, 60, 52, 53, 45, 46, 47, 39, 31, 23, 15, 7, 6, 14, 22, 30, 38, 37, 29, 21, 13, 5, 4,
    12, 20, 28, 36, 44, 43, 42, 41, 49, 50, 51, 59, 58, 57, 56, 48, 40, 32, 24, 16, 8, 0, 1, 2, 3, 11, 19,
    27, 35, 34, 26, 18, 10, 9, 17, 25, 33,
  ]);
});

test("the line moves on to a neighbour and back along itself", () => {
  const state = createEasyState();
  drawStroke(state, [15, 20, 21], 100);
  assert.deepEqual(state.line, [10, 15, 20, 21]);
  assert.equal(state.countReachedNumbers(), 2);
  drawStroke(state, [15], 1000);
  assert.deepEqual(state.line, [10, 15]);
});

test("walls, numbers out of order and going past the last number are refused", () => {
  const walled = createSmallState();
  assert.equal(walled.applyAction({ time: 100, kind: "start", square: 3 }), false);
  assert.equal(walled.actions.length, 0);

  const early = createSmallState();
  drawStroke(early, [1, 2, 5], 100);
  assert.equal(early.applyAction({ time: 900, kind: "move", square: 8 }), false);
  assert.deepEqual(early.line, [0, 1, 2, 5]);

  const past = createSmallState();
  drawStroke(past, [1, 4, 5, 8], 100);
  assert.equal(past.isStuckAtLastNumber(), true);
  assert.equal(past.applyAction({ time: 900, kind: "move", square: 7 }), false);
  assert.equal(past.isSolved, false);
});

test("a whole stroke is taken back by one undo", () => {
  const state = createEasyState();
  drawStroke(state, [15, 20, 21], 100);
  drawStroke(state, [22, 23], 1000);
  state.applyAction({ time: 2000, kind: "undo" });
  assert.deepEqual(state.line, [10, 15, 20, 21]);
  state.applyAction({ time: 3000, kind: "undo" });
  assert.deepEqual(state.line, [10]);
  assert.equal(state.canUndo(), false);
  assert.equal(state.applyAction({ time: 4000, kind: "undo" }), false);
});

test("undo has no limit and goes back to the start", () => {
  const state = createEasyState();
  let time = 0;
  // Wanders about, one stroke at a time, taking whichever squares are allowed.
  for (let tryCount = 0; tryCount < 3000; tryCount += 1) {
    time += 100;
    state.applyAction({ time, kind: "start", square: (tryCount * 7) % 25 });
  }
  assert.ok(state.earlierLines.length > 100);
  while (state.canUndo()) {
    assert.equal(state.applyAction({ time, kind: "undo" }), true);
  }
  assert.deepEqual(state.line, [10]);
});

test("undo passes over a stroke that ended where it began", () => {
  const state = createEasyState();
  drawStroke(state, [15], 100);
  drawStroke(state, [20, 15], 1000);
  state.applyAction({ time: 2000, kind: "undo" });
  assert.deepEqual(state.line, [10]);
  assert.equal(state.canUndo(), false);
});

test("a straight way is found only when nothing is in the way", () => {
  const state = createEasyState();
  assert.deepEqual(state.findStraightWay(20), [15, 20]);
  assert.deepEqual(state.findStraightWay(0), [5, 0]);
  // Square 12 is a later number, 6 is not in line and 10 is where the line is.
  for (const square of [12, 6, 10]) {
    assert.deepEqual(state.findStraightWay(square), [], String(square));
  }
  assert.deepEqual(state.line, [10]);
  assert.deepEqual(createSmallState().findStraightWay(6), []);
});

test("a hint cuts a wrong line back", () => {
  const state = createEasyState();
  drawStroke(state, [11], 100);
  state.applyAction({ time: 200, kind: "hint" });
  assert.deepEqual(state.line, [10]);
  assert.equal(state.hintCutLine, true);
  assert.deepEqual(state.hintedSquares, []);
  assert.equal(state.hintsUsed, 1);
  state.applyAction({ time: 300, kind: "undo" });
  assert.deepEqual(state.line, [10, 11]);
});

test("a hint shows the way on from a right line", () => {
  const state = createEasyState();
  drawStroke(state, [15], 100);
  state.applyAction({ time: 200, kind: "hint" });
  assert.deepEqual(state.line, [10, 15]);
  assert.equal(state.hintCutLine, false);
  assert.deepEqual(state.hintedSquares, [15, 20, 21, 22]);
  drawStroke(state, [20], 300);
  assert.deepEqual(state.hintedSquares, []);
});

test("the time for each number counts the wrong tries", () => {
  const state = createEasyState();
  drawStroke(state, [11], 1000);
  drawStroke(state, [10], 2000);
  drawStroke(state, [15], 3000);
  drawStroke(state, [20], 5000);
  drawStroke(state, [21], 6000);
  assert.deepEqual(state.turnTimes, [5000, 1000, 0, 0, 0]);
});

test("scores grow with size, pace and level, and shrink with hints", () => {
  const easyPuzzle = createPuzzleFromSeed(parseSeed(EASY_SEED));
  const hardPuzzle = createPuzzleFromSeed(parseSeed("H1-BCDF-GHJK"));
  // The total score for solving a board this way.
  const score = (puzzle, gap, level, isTimed, hintCount) => {
    const { state, time } = solveBoard(puzzle, gap, hintCount);
    return calculateScore(state, time, level, isTimed).total;
  };
  const plain = score(easyPuzzle, 1000, 1, true, 0);
  assert.ok(score(hardPuzzle, 1000, 1, true, 0) > plain);
  assert.ok(score(easyPuzzle, 200, 1, true, 0) > plain);
  assert.ok(score(easyPuzzle, 1000, 40, true, 0) > plain);
  assert.ok(score(easyPuzzle, 1000, 1, true, 1) < plain);
  assert.ok(score(easyPuzzle, 1000, 1, false, 0) < plain);
  // Without a clock, the pace makes no difference.
  assert.equal(score(easyPuzzle, 200, 1, false, 0), score(easyPuzzle, 60000, 1, false, 0));
});

test("undoing and reaching a number again earns nothing more", () => {
  const state = createEasyState();
  drawStroke(state, [15, 20], 500);
  const firstScore = calculateScore(state, 600, 1, true).total;
  assert.ok(firstScore > 0);
  for (let tryCount = 1; tryCount <= 5; tryCount += 1) {
    state.applyAction({ time: tryCount * 10000, kind: "undo" });
    drawStroke(state, [15, 20], tryCount * 10000 + 100);
    assert.ok(calculateScore(state, tryCount * 10000 + 200, 1, true).total <= firstScore);
  }
});

test("a replay survives the trip through a link, and a damaged one is refused", async () => {
  const seed = parseSeed("M6-BCDF-GHJK");
  const { state, time } = solveBoard(createPuzzleFromSeed(seed), 400);
  const replay = createReplay("solo", seed.text, true, ["Ada"], [{ player: 0, duration: time, actions: state.actions }]);
  const linkText = await replayToLinkText(replay);
  const opened = await linkTextToReplay(linkText);
  assert.deepEqual(opened.replay, replay);
  assert.deepEqual(opened.boards[0].actions, state.actions);
  assert.equal(await linkTextToReplay(linkText.slice(0, -5)), null);
});

test("a race has one board for each player", () => {
  const seed = parseSeed(EASY_SEED);
  const { state, time } = solveBoard(createPuzzleFromSeed(seed), 400);
  const board = { player: 0, duration: time, actions: state.actions };
  const otherBoard = { ...board, player: 1 };
  const race = createReplay("race", seed.text, true, ["Ada", "Ben"], [board, otherBoard]);
  assert.equal(readReplay(race).boards.length, 2);
  const doubled = createReplay("race", seed.text, true, ["Ada", "Ben"], [board, board]);
  assert.equal(readReplay(doubled), null);
});
