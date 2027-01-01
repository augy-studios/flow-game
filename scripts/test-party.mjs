// Checks the rules of a party: seats, races and what guests are told.
// Run with: node scripts/test-party.mjs

import assert from "node:assert/strict";
import { test } from "node:test";
import { playActions } from "../main-site/js/game-state.js";
import { PartyGame } from "../main-site/js/party-game.js";
import { MOST_PLAYERS, readReplay, unpackActions } from "../main-site/js/replay-format.js";

const SEED_TEXT = "E1-BCDF-GHJK";
// The time a game started at 0 begins, once the countdown is over.
const AFTER_COUNTDOWN = 3000;

// A party of three with a game ready to start.
function createParty() {
  const party = new PartyGame("host-id", "Ada");
  party.addPlayer("ben-id", "Ben");
  party.addPlayer("cleo-id", "Cleo");
  party.changeOptions({ seedText: SEED_TEXT });
  return party;
}

// Draws the first part of the answer for one player, a square every half
// second. Returns the time of the last move.
function drawFor(party, playerId, startTime, squareCount) {
  const { answerPath } = party.match.puzzle;
  let time = startTime;
  let kind = "start";
  for (const square of answerPath.slice(1, squareCount)) {
    time += 500;
    party.playAction(playerId, { kind, square }, time);
    kind = "move";
  }
  return time;
}

// Solves the board for one player. Returns the time.
function solveFor(party, playerId, startTime) {
  return drawFor(party, playerId, startTime, party.match.puzzle.answerPath.length);
}

// The names in the standings, best first.
function standingNames(party, now) {
  return party.getStandings(now).map((line) => {
    return line.name;
  });
}

test("a race ends when everyone is done, and solved boards come first", () => {
  const party = createParty();
  party.start(0);
  party.giveUp("host-id", AFTER_COUNTDOWN + 1000);
  solveFor(party, "ben-id", AFTER_COUNTDOWN + 60000);
  assert.equal(party.phase, "playing");
  solveFor(party, "cleo-id", AFTER_COUNTDOWN);
  assert.equal(party.phase, "over");
  assert.deepEqual(standingNames(party, 100000), ["Cleo", "Ben", "Ada"]);
  const opened = readReplay(JSON.parse(JSON.stringify(party.getReplay())));
  assert.equal(opened.replay.kind, "race");
  assert.equal(opened.boards.length, 3);
});

test("standings follow the score while everyone is still playing", () => {
  const party = createParty();
  party.start(0);
  const squareCount = party.match.puzzle.answerPath.length;
  drawFor(party, "ben-id", AFTER_COUNTDOWN, Math.floor(squareCount / 2));
  drawFor(party, "cleo-id", AFTER_COUNTDOWN, squareCount - 1);
  assert.deepEqual(standingNames(party, 30000), ["Cleo", "Ben", "Ada"]);
  const [first, second, third] = party.getStandings(30000);
  assert.equal(first.squares, squareCount - 1);
  assert.equal(second.squares, Math.floor(squareCount / 2));
  assert.equal(third.squares, 1);
  assert.ok(first.score > second.score);
});

test("a solved board beats a higher score that is not solved", () => {
  const party = createParty();
  party.start(0);
  const squareCount = party.match.puzzle.answerPath.length;
  drawFor(party, "ben-id", AFTER_COUNTDOWN, squareCount - 1);
  // Cleo takes so long that no bonus for speed is left.
  solveFor(party, "cleo-id", AFTER_COUNTDOWN + 3000000);
  assert.equal(standingNames(party, AFTER_COUNTDOWN + 4000000)[0], "Cleo");
});

test("with the same score, the faster player comes first", () => {
  const party = createParty();
  party.start(0);
  // Both are quick enough to earn every bonus in full, Cleo by a little more.
  for (const [playerId, startTime] of [["ben-id", AFTER_COUNTDOWN + 200], ["cleo-id", AFTER_COUNTDOWN]]) {
    party.match.puzzle.answerPath.slice(1).forEach((square, stepIndex) => {
      party.playAction(playerId, { kind: "move", square }, startTime + 200 * (stepIndex + 1));
    });
  }
  const [first, second] = party.getStandings(AFTER_COUNTDOWN + 20000);
  assert.equal(first.score, second.score);
  assert.deepEqual([first.name, second.name], ["Cleo", "Ben"]);
});

test("giving up stops a board, and the race ends once all have stopped", () => {
  const party = createParty();
  party.start(0);
  drawFor(party, "ben-id", AFTER_COUNTDOWN, 4);
  party.giveUp("ben-id", 8000);
  const board = party.findBoard("ben-id");
  assert.equal(board.endedAt, 8000 - AFTER_COUNTDOWN);
  const actionCount = board.state.actions.length;
  party.playAction("ben-id", { kind: "undo" }, 9000);
  party.giveUp("ben-id", 9000);
  assert.equal(board.state.actions.length, actionCount);
  assert.equal(board.endedAt, 8000 - AFTER_COUNTDOWN);
  const snapshot = party.getSnapshot("ben-id", party.getStandings(9000), 9000);
  assert.equal(snapshot.board.isDone, true);
  assert.equal(snapshot.board.isSolved, false);
  assert.equal(party.phase, "playing");
  party.giveUp("host-id", 10000);
  party.giveUp("cleo-id", 11000);
  assert.equal(party.phase, "over");
});

test("nothing can be played during the countdown", () => {
  const party = createParty();
  party.start(0);
  const square = party.match.puzzle.answerPath[1];
  party.playAction("ben-id", { kind: "start", square }, AFTER_COUNTDOWN - 1);
  assert.equal(party.findBoard("ben-id").state.actions.length, 0);
});

test("a late player waits for the next race", () => {
  const party = createParty();
  party.start(0);
  party.addPlayer("dan-id", "Dan");
  assert.equal(party.findBoard("dan-id"), undefined);
  party.playAction("dan-id", { kind: "start", square: party.match.puzzle.answerPath[1] }, 4000);
  party.giveUp("dan-id", 4000);
  assert.equal(party.getSnapshot("dan-id", party.getStandings(4000), 4000).board, null);
  assert.equal(party.getHistory("dan-id"), null);
  const line = party.getStandings(4000).find((standing) => {
    return standing.name === "Dan";
  });
  assert.equal(line.isPlaying, false);
  party.end(5000);
  assert.equal(readReplay(party.getReplay()).boards.length, 3);
  party.returnToLobby();
  party.start(0);
  assert.notEqual(party.findBoard("dan-id"), undefined);
});

test("a player who was away at the start waits too", () => {
  const party = createParty();
  party.setConnected("ben-id", false, 0);
  party.start(0);
  party.setConnected("ben-id", true, 5000);
  assert.equal(party.findBoard("ben-id"), undefined);
});

test("a player who comes back has the same seat and board", () => {
  const party = createParty();
  party.start(0);
  drawFor(party, "ben-id", AFTER_COUNTDOWN, 3);
  const { seat } = party.findPlayer("ben-id");
  party.setConnected("ben-id", false, 5000);
  party.addPlayer("ben-id", "Ben");
  assert.equal(party.findPlayer("ben-id").seat, seat);
  assert.equal(party.findBoard("ben-id").state.line.length, 3);
});

test("a guest can rebuild its board from the history", () => {
  const party = createParty();
  assert.equal(party.getHistory("ben-id"), null);
  party.start(0);
  drawFor(party, "ben-id", AFTER_COUNTDOWN, 5);
  party.playAction("ben-id", { kind: "undo" }, 8000);
  drawFor(party, "ben-id", 9000, 4);
  party.playAction("ben-id", { kind: "hint" }, 12000);
  const board = party.findBoard("ben-id");
  const history = JSON.parse(JSON.stringify(party.getHistory("ben-id")));
  assert.equal(history.type, "history");
  assert.equal(history.matchNumber, 1);
  const { puzzle } = party.match;
  const actions = unpackActions(history.actions, puzzle.answerPath.length);
  const rebuilt = playActions(puzzle, actions);
  assert.deepEqual(rebuilt.actions, board.state.actions);
  assert.deepEqual(rebuilt.line, board.state.line);
  assert.deepEqual(rebuilt.hintedSquares, board.state.hintedSquares);
  assert.equal(rebuilt.canUndo(), board.state.canUndo());
  const snapshot = party.getSnapshot("ben-id", party.getStandings(13000), 13000);
  assert.equal(snapshot.board.actionCount, actions.length);
  assert.equal("line" in snapshot.board, false);
});

test("a race waits a while for somebody who went away, then ends", () => {
  const party = createParty();
  party.start(0);
  solveFor(party, "host-id", AFTER_COUNTDOWN);
  solveFor(party, "ben-id", AFTER_COUNTDOWN);
  party.setConnected("cleo-id", false, 40000);
  party.endIfEveryoneIsDone(41000);
  assert.equal(party.phase, "playing");
  party.endIfEveryoneIsDone(71000);
  assert.equal(party.phase, "over");
  // Cleo's board never ended by itself, and the replay must still open.
  assert.equal(readReplay(party.getReplay()).boards.length, 3);
  party.returnToLobby();
  assert.equal(party.options.level, 1);
  party.removeAbsentPlayers(["ben-id"]);
  assert.equal(party.players.length, 2);
  party.start(0);
  party.removePlayer("ben-id");
  party.endIfEveryoneIsDone(4000);
  party.end(4000);
  assert.notEqual(readReplay(party.getReplay()), null);
});

test("the next race is a level up after a solved board, unless a seed was typed", () => {
  const party = createParty();
  party.changeOptions({ seedText: "" });
  party.start(0);
  solveFor(party, "ben-id", AFTER_COUNTDOWN);
  party.end(60000);
  party.returnToLobby();
  assert.equal(party.options.level, 2);
});

test("two players with one name can be told apart", () => {
  const party = createParty();
  party.addPlayer("other-ben-id", "ben");
  assert.equal(party.findPlayer("other-ben-id").name, "ben 2");
  party.addPlayer("ben-id", "Ben");
  assert.equal(party.findPlayer("ben-id").name, "Ben");
});

test("a wrong action from a guest is ignored", () => {
  const party = createParty();
  party.start(0);
  const { answerPath } = party.match.puzzle;
  const badActions = [
    null,
    undefined,
    7,
    "start",
    [],
    {},
    { kind: "tap", square: 0 },
    { kind: "start" },
    { kind: "start", square: -1 },
    { kind: "start", square: answerPath.length },
    { kind: "start", square: String(answerPath[1]) },
    { kind: "start", square: 1.5 },
    // Not next to the start of the line.
    { kind: "move", square: answerPath[answerPath.length - 1] },
    // There is nothing to take back yet.
    { kind: "undo" },
  ];
  for (const action of badActions) {
    party.playAction("ben-id", action, 5000);
  }
  party.playAction("nobody-id", { kind: "start", square: answerPath[1] }, 5000);
  const { state } = party.findBoard("ben-id");
  assert.equal(state.actions.length, 0);
  assert.equal(state.line.length, 1);
  // Only the parts that belong in an action are kept.
  party.playAction("ben-id", { kind: "start", square: answerPath[1], time: -50, extra: true }, 6000);
  assert.deepEqual(state.actions, [{ kind: "start", square: answerPath[1], time: 3000 }]);
});

test("seats run out, and ids stay private", () => {
  const party = new PartyGame("host-id", "Ada");
  for (let guestNumber = 1; guestNumber <= MOST_PLAYERS; guestNumber += 1) {
    party.addPlayer(`guest-${guestNumber}`, "");
  }
  assert.equal(party.players.length, MOST_PLAYERS);
  const message = JSON.stringify(party.getSnapshot("guest-1", party.getStandings(0), 0));
  assert.equal(message.includes("guest-2"), false);
  assert.equal(message.includes("host-id"), false);
});
