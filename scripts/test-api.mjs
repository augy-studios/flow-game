// Tests for the server code: the anti-cheat check, names and every endpoint.
// The database is replaced by a small imitation, so nothing goes online.
// Run with: node scripts/test-api.mjs

import assert from "node:assert/strict";
import listLeaderboard from "../main-site/api/leaderboard/index.js";
import checkName from "../main-site/api/leaderboard/name.js";
import submitScore from "../main-site/api/leaderboard/submit.js";
import finishLevel from "../main-site/api/level/finish.js";
import startLevel from "../main-site/api/level/start.js";
import createReplayLink from "../main-site/api/replay/create.js";
import readReplayLink from "../main-site/api/replay/index.js";
import { cleanName, isRudeName } from "../main-site/api/_lib/names.js";
import { verifyGame } from "../main-site/api/_lib/verify.js";
import { GameState, MOST_ACTIONS, playActions } from "../main-site/js/game-state.js";
import { createReplay, packActions } from "../main-site/js/replay-format.js";
import { calculateScore } from "../main-site/js/score.js";
import { createPuzzleFromSeed, parseSeed } from "../main-site/js/seed.js";

// An easy level 6 board, which is six squares along each side.
const SEED_TEXT = "E6-BCDF-GHJK";
const CLIENT_KEY = "test-browser-key-0001";
const OTHER_CLIENT_KEY = "test-browser-key-0002";
const PLAY_ID = "11111111-1111-4111-8111-111111111111";

let passedCount = 0;

// Runs one named test and reports it.
async function test(testName, run) {
  try {
    await run();
    passedCount += 1;
    console.log(`ok   ${testName}`);
  } catch (error) {
    console.log(`FAIL ${testName}`);
    console.log(error);
    process.exitCode = 1;
  }
}

// An honest solution: one stroke along the answer, `gap` milliseconds for each
// square.
function solve(seedText, gap = 500) {
  const puzzle = createPuzzleFromSeed(parseSeed(seedText));
  const actions = puzzle.answerPath.slice(1).map((square, stepIndex) => {
    let kind = "move";
    if (stepIndex === 0) {
      kind = "start";
    }
    return { time: (stepIndex + 1) * gap, kind, square };
  });
  return { puzzle, actions, duration: actions[actions.length - 1].time };
}

// A solution made of the actions given, with the time its last one was made.
function makeSolution(actions) {
  return { actions, duration: actions[actions.length - 1].time };
}

// A solution that draws every square as a stroke of its own, `gap` apart, after
// a first wait of five seconds.
function solveInStrokes(gap) {
  return makeSolution(
    solve(SEED_TEXT).actions.map((action, actionIndex) => {
      return { time: 5000 + actionIndex * gap, kind: "start", square: action.square };
    }),
  );
}

// Moves that follow the answer until `isWanted` picks a square the line could
// be sent to next, then try it. `isWanted` gets the board and the square.
function tryBadMove(puzzle, isWanted) {
  const state = new GameState(puzzle);
  const squareCount = puzzle.answerPath.length;
  for (const nextSquare of puzzle.answerPath.slice(1)) {
    for (let square = 0; square < squareCount; square += 1) {
      if (!state.line.includes(square) && isWanted(state, square)) {
        const time = (state.actions.length + 1) * 500;
        return makeSolution([...state.actions, { time, kind: "start", square }]);
      }
    }
    state.applyAction({ time: (state.actions.length + 1) * 500, kind: "start", square: nextSquare });
  }
  return null;
}

// Runs the verifier on a solution, with any part of the input replaced.
function verify(solution, changes = {}) {
  return verifyGame({
    seed: parseSeed(SEED_TEXT),
    packedActions: packActions(solution.actions),
    claimedDuration: solution.duration,
    elapsedMilliseconds: solution.duration + 500,
    ...changes,
  });
}

// Expects the verifier to refuse with this error code.
function assertRefused(code, run) {
  assert.throws(run, (error) => {
    assert.equal(error.code, code);
    return true;
  });
}

// ----- A small imitation of the database -----

let database;

// Empties the imitation database.
function resetDatabase() {
  database = { games: [], plays: [], replays: [], isAllowed: true, nameStatus: "ok", rateCalls: [], queries: [], isBroken: false };
}

// A fetch-style answer.
function answer(status, data) {
  // A 204 answer may not have a body, so no data means null and not "".
  let text = null;
  if (data !== undefined) {
    text = JSON.stringify(data);
  }
  return new Response(text, { status });
}

// The rows whose id matches the "id=eq.x" part of an address.
function rowsWithId(rows, url) {
  return rows.filter((row) => {
    return `eq.${row.id}` === url.searchParams.get("id");
  });
}

// Imitates the database functions.
function runFunction(functionName, parameters) {
  if (functionName === "uwuflow_hit_rate_limit") {
    database.rateCalls.push(parameters);
    return answer(200, database.isAllowed);
  }
  if (functionName === "uwuflow_prune") {
    return answer(204);
  }
  if (functionName === "uwuflow_record_play") {
    const levelIsDone = database.plays.some((play) => {
      const isSameLevel = play.difficulty === parameters.given_difficulty && play.level === parameters.given_level;
      return isSameLevel && play.client_key === parameters.given_client_key;
    });
    if (levelIsDone) {
      return answer(200, [{ status: "level_done" }]);
    }
    const play = {
      id: parameters.given_play_id,
      client_key: parameters.given_client_key,
      difficulty: parameters.given_difficulty,
      level: parameters.given_level,
      game_id: parameters.given_game_id,
      score: parameters.given_score,
      duration_milliseconds: parameters.given_duration_milliseconds,
      is_timed: parameters.given_is_timed,
    };
    database.plays.push(play);
    return answer(200, [{ status: "ok", ...play }]);
  }
  if (functionName === "uwuflow_name_play") {
    if (database.nameStatus !== "ok") {
      return answer(200, [{ status: database.nameStatus }]);
    }
    const places = { best_score: 900, best_rank: 2, total: 1500, levels: 2, total_rank: 1 };
    return answer(200, [{ status: "ok", ...places, top_level: null, top_level_rank: null }]);
  }
  return answer(404, { message: "no such function" });
}

// Stands in for fetch and answers like the Supabase REST interface.
globalThis.fetch = async (address, request) => {
  if (database.isBroken) {
    return answer(500, { message: "broken" });
  }
  const url = new URL(address);
  const path = url.pathname.replace("/rest/v1/", "");
  database.queries.push(`${path}${url.search}`);
  let sent;
  if (request.body !== undefined) {
    sent = JSON.parse(request.body);
  }
  if (path.startsWith("rpc/")) {
    return runFunction(path.slice(4), sent);
  }
  if (path === "uwuflow_games" && request.method === "POST") {
    const number = String(database.games.length + 1).padStart(12, "0");
    const game = { id: `00000000-0000-4000-8000-${number}`, created_at: new Date().toISOString(), ...sent };
    database.games.push(game);
    return answer(201, [{ id: game.id }]);
  }
  if (path === "uwuflow_games") {
    return answer(200, rowsWithId(database.games, url));
  }
  if (path === "uwuflow_plays") {
    return answer(200, rowsWithId(database.plays, url));
  }
  if (path === "uwuflow_replays" && request.method === "POST") {
    database.replays.push(sent);
    return answer(201);
  }
  if (path === "uwuflow_replays") {
    return answer(200, database.replays.filter((row) => {
      return `eq.${row.id}` === url.searchParams.get("id") || `eq.${row.content_hash}` === url.searchParams.get("content_hash");
    }));
  }
  if (path === "uwuflow_leaderboard_best") {
    return answer(200, [{ name: "Ada", score: 900, difficulty: "hard", level: 3 }]);
  }
  if (path === "uwuflow_leaderboard_total") {
    return answer(200, [{ name: "Ada", total: 1500, levels: 2 }]);
  }
  if (path === "uwuflow_leaderboard_level") {
    return answer(200, [{ name: "Ada", level: 12 }, { name: "Ben", level: 4 }]);
  }
  return answer(404, { message: "no such table" });
};

// Calls an endpoint the way the host would and returns what it replied.
async function call(handler, { method = "POST", body, query = {}, headers = {} } = {}) {
  const reply = { status: null, data: null, headers: {} };
  // Stands in for the host's response object and records what is sent.
  const response = {
    setHeader(headerName, value) {
      reply.headers[headerName] = value;
    },
    status(status) {
      reply.status = status;
      return response;
    },
    json(data) {
      reply.data = data;
      return response;
    },
  };
  await handler({ method, body, query, headers: { "x-real-ip": "192.0.2.1", ...headers } }, response);
  return reply;
}

// Starts a level and returns what the page would send to finish it. The start
// is moved back in time, as if the level had been played.
async function startedLevel(secondsAgo = 20) {
  const reply = await call(startLevel, { body: { clientKey: CLIENT_KEY, difficulty: "easy", level: 6 } });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
  const game = database.games[database.games.length - 1];
  game.created_at = new Date(Date.now() - secondsAgo * 1000).toISOString();
  const solution = solve(reply.data.seed);
  const body = {
    playId: PLAY_ID,
    gameId: reply.data.gameId,
    seed: reply.data.seed,
    clientKey: CLIENT_KEY,
    duration: solution.duration,
    actions: packActions(solution.actions),
    name: null,
  };
  return { reply, game, solution, body };
}

// What the page sends for a level it dealt without a connection.
function offlineLevel(changes = {}) {
  const solution = solve(SEED_TEXT);
  return {
    playId: PLAY_ID,
    gameId: null,
    seed: SEED_TEXT,
    clientKey: CLIENT_KEY,
    duration: solution.duration,
    actions: packActions(solution.actions),
    name: null,
    ...changes,
  };
}

// ----- The verifier -----

const honest = solve(SEED_TEXT);
const honestState = playActions(honest.puzzle, honest.actions);

await test("an honest level passes and is scored by calculateScore", () => {
  const result = verify(honest);
  assert.equal(result.duration, honest.duration);
  assert.equal(result.isTimed, true);
  assert.equal(result.hintsUsed, 0);
  assert.equal(result.score, calculateScore(honestState, honest.duration, 6, true).total);
  assert.deepEqual(result.packedActions, packActions(honest.actions));
});

await test("an untimed level ignores the clock and earns no speed bonus", () => {
  const result = verify(honest, { elapsedMilliseconds: null });
  assert.equal(result.isTimed, false);
  assert.equal(result.duration, honest.duration);
  assert.equal(result.score, calculateScore(honestState, honest.duration, 6, false).total);
  assert.ok(result.score < verify(honest).score);
});

await test("waiting on the server's clock counts", () => {
  const result = verify(honest, { elapsedMilliseconds: 100000 });
  assert.equal(result.duration, 97000);
  assert.ok(result.score < verify(honest).score);
});

await test("a hint lowers the score", () => {
  const hinted = solve(SEED_TEXT);
  hinted.actions.unshift({ time: 100, kind: "hint" });
  const result = verify(hinted);
  assert.equal(result.hintsUsed, 1);
  assert.ok(result.score < verify(honest).score);
});

await test("a tampered log is refused", () => {
  const tampered = packActions(honest.actions);
  tampered[0][2] = honest.puzzle.answerPath[honest.puzzle.answerPath.length - 1];
  assert.throws(() => {
    return verify(honest, { packedActions: tampered });
  });
  assertRefused("illegal_move", () => {
    return verify(honest, { packedActions: [[100, "undo"], ...packActions(honest.actions)] });
  });
});

await test("an unsolved board is refused", () => {
  assertRefused("not_solved", () => {
    return verify(makeSolution(honest.actions.slice(0, -2)));
  });
});

await test("a move after solving is refused", () => {
  const last = { time: honest.duration + 500, kind: "move", square: honest.puzzle.answerPath[0] };
  assertRefused("illegal_move", () => {
    return verify(makeSolution([...honest.actions, last]));
  });
});

await test("a line through a wall is refused", () => {
  const { puzzle } = honest;
  assert.ok(puzzle.walls.length > 0);
  const cheat = tryBadMove(puzzle, (state, square) => {
    const endSquare = state.getEndSquare();
    const isNumbered = puzzle.numberSquares.includes(square);
    return !isNumbered && puzzle.walls.some((wall) => {
      return wall.includes(endSquare) && wall.includes(square);
    });
  });
  assert.notEqual(cheat, null);
  assertRefused("illegal_move", () => {
    return verify(cheat);
  });
});

await test("a line that skips a number is refused", () => {
  const { puzzle } = honest;
  const cheat = tryBadMove(puzzle, (state, square) => {
    const isNextTo = puzzle.neighbours[state.getEndSquare()].includes(square);
    return isNextTo && puzzle.numberSquares.indexOf(square) > state.countReachedNumbers();
  });
  assert.notEqual(cheat, null);
  assertRefused("illegal_move", () => {
    return verify(cheat);
  });
});

await test("one fast stroke by a person is accepted, timed or not", () => {
  const swift = solve(SEED_TEXT, 100);
  verify(swift);
  verify(swift, { elapsedMilliseconds: null });
});

await test("a straight tap sends several moves at once, which is accepted", () => {
  const tapped = solve(SEED_TEXT);
  tapped.actions.forEach((action, actionIndex) => {
    action.time = 1000 * (1 + Math.floor(actionIndex / 5));
  });
  verify(makeSolution(tapped.actions));
});

await test("a board drawn too fast is refused, timed or not", () => {
  for (const elapsedMilliseconds of [null, 20000]) {
    assertRefused("too_fast", () => {
      return verify(solve(SEED_TEXT, 20), { elapsedMilliseconds });
    });
  }
});

await test("many strokes within 50 milliseconds are refused, timed or not", () => {
  for (const elapsedMilliseconds of [null, 20000]) {
    assertRefused("moves_too_quick", () => {
      return verify(solveInStrokes(10), { elapsedMilliseconds });
    });
  }
  verify(solveInStrokes(50));
});

await test("fewer than eight quick strokes are let through", () => {
  const solution = solve(SEED_TEXT);
  const hints = [];
  for (let hintCount = 1; hintCount <= 6; hintCount += 1) {
    hints.push({ time: hintCount * 10, kind: "hint" });
  }
  // Six hints and the one stroke make seven.
  verify(makeSolution([...hints, ...solution.actions]));
  assertRefused("moves_too_quick", () => {
    return verify(makeSolution([...hints, { time: 70, kind: "hint" }, ...solution.actions]));
  });
});

await test("undo and hint are checked like any other move", () => {
  const solution = solve(SEED_TEXT);
  const first = solution.actions[0];
  const detour = [
    { time: 100, kind: "start", square: first.square },
    { time: 200, kind: "undo" },
    { time: 300, kind: "hint" },
  ];
  const result = verify(makeSolution([...detour, ...solution.actions]));
  assert.equal(result.hintsUsed, 1);
  assert.equal(result.packedActions.length, solution.actions.length + detour.length);
  assertRefused("illegal_move", () => {
    return verify(makeSolution([{ time: 100, kind: "undo" }, ...solution.actions]));
  });
});

await test("the longest game the rules allow is accepted", () => {
  const solution = solve(SEED_TEXT);
  const startSquare = solution.puzzle.numberSquares[0];
  const actions = [];
  // One stroke to and fro between the first two squares, then the answer.
  while (actions.length + 2 + solution.actions.length <= MOST_ACTIONS) {
    actions.push({ time: actions.length + 1, kind: "move", square: solution.actions[0].square });
    actions.push({ time: actions.length + 1, kind: "move", square: startSquare });
  }
  for (const action of solution.actions) {
    actions.push({ ...action, time: action.time + 20000 });
  }
  const longest = makeSolution(actions);
  assert.ok(actions.length >= MOST_ACTIONS - 1);
  assert.ok(JSON.stringify(packActions(actions)).length < 200 * 1024);
  verify(longest);
});

await test("clocks that do not agree are refused", () => {
  assertRefused("clock_mismatch", () => {
    return verify(honest, { elapsedMilliseconds: honest.duration - 2001 });
  });
  verify(honest, { elapsedMilliseconds: honest.duration - 2000 });
  assertRefused("bad_duration", () => {
    return verify(honest, { claimedDuration: honest.duration + 1 });
  });
});

await test("a seed with a different board size is refused", () => {
  assert.throws(() => {
    return verify(honest, { seed: parseSeed("E1-BCDF-GHJK") });
  });
});

await test("garbage is refused", () => {
  const tooMany = new Array(MOST_ACTIONS + 1).fill([1, "hint"]);
  const garbage = [
    undefined, null, 7, "move", {}, [], [null], [[1, "fly"]], [[-1, "undo"]],
    [[1.5, "move", 0]], [[1, "move", 999]], [[1, "start"]], tooMany,
  ];
  for (const packedActions of garbage) {
    assertRefused("bad_actions", () => {
      return verify(honest, { packedActions });
    });
  }
  for (const claimedDuration of [undefined, null, "6000", -1, 1.5, Number.NaN]) {
    assertRefused("bad_duration", () => {
      return verify(honest, { claimedDuration });
    });
  }
});

// ----- Names -----

await test("names are tidied and checked", () => {
  assert.equal(cleanName("  Ada   Lovelace "), "Ada Lovelace");
  assert.equal(Array.from(cleanName("a".repeat(30))).length, 20);
  assert.equal(cleanName("Grape therapist"), "Grape therapist");
  assert.equal(cleanName("குமார்"), "குமார்");
  assert.equal(cleanName("小明"), "小明");
  for (const badName of [undefined, 12, "", "   ", "<b>", "___", "sh1t", "big ass", "f u c k"]) {
    assert.throws(() => {
      return cleanName(badName);
    });
  }
  assert.equal(isRudeName("assist"), false);
});

// ----- Endpoints -----

resetDatabase();
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_KEY;

await test("without the Supabase variables every endpoint answers 503", async () => {
  const posts = [startLevel, finishLevel, submitScore, checkName, createReplayLink];
  for (const handler of posts) {
    const reply = await call(handler, { body: {} });
    assert.equal(reply.status, 503);
    assert.equal(reply.data.error, "not_configured");
  }
  for (const handler of [listLeaderboard, readReplayLink]) {
    assert.equal((await call(handler, { method: "GET" })).status, 503);
  }
});

process.env.SUPABASE_URL = "https://database.invalid";
process.env.SUPABASE_SERVICE_KEY = "test-service-key";

await test("wrong method, bad JSON, oversized body", async () => {
  assert.equal((await call(startLevel, { method: "GET" })).status, 405);
  assert.equal((await call(checkName, { body: "{oops" })).data.error, "bad_json");
  assert.equal((await call(checkName, { body: "[1]" })).data.error, "bad_json");
  assert.equal((await call(checkName, { body: { name: "a".repeat(300000) } })).status, 413);
  assert.equal((await call(checkName, { body: {}, headers: { "content-length": "900000" } })).status, 413);
});

await test("start checks its input and stores the level", async () => {
  resetDatabase();
  const good = { clientKey: CLIENT_KEY, difficulty: "easy", level: 6 };
  assert.equal((await call(startLevel, { body: { ...good, clientKey: "short" } })).data.error, "bad_client_key");
  assert.equal((await call(startLevel, { body: { ...good, difficulty: "huge" } })).data.error, "bad_difficulty");
  assert.equal((await call(startLevel, { body: { ...good, level: 0 } })).data.error, "bad_level");
  assert.equal((await call(startLevel, { body: { ...good, level: "6" } })).data.error, "bad_level");
  const { reply, game } = await startedLevel();
  assert.equal(parseSeed(reply.data.seed).level, 6);
  assert.equal(parseSeed(reply.data.seed).difficulty, "easy");
  assert.equal(game.seed, reply.data.seed);
});

await test("rate limit answers 429 and never stores the address", async () => {
  resetDatabase();
  database.isAllowed = false;
  const reply = await call(startLevel, { body: { clientKey: CLIENT_KEY, difficulty: "easy", level: 1 } });
  assert.equal(reply.status, 429);
  // Matches the action name and then a SHA-256 hash in hexadecimal.
  assert.match(database.rateCalls[0].bucket_name, /^start:[0-9a-f]{64}$/);
});

await test("only levels the server did not start count towards the offline limit", async () => {
  // How many requests were counted towards the offline limit.
  function countOfflineCalls() {
    return database.rateCalls.filter((rateCall) => {
      return rateCall.bucket_name.startsWith("finish-offline:");
    }).length;
  }
  resetDatabase();
  const { body } = await startedLevel();
  await call(finishLevel, { body });
  assert.equal(countOfflineCalls(), 0);

  const madeUpGameId = "99999999-9999-4999-8999-999999999999";
  for (const gameId of [null, madeUpGameId]) {
    resetDatabase();
    const reply = await call(finishLevel, { body: { ...body, gameId } });
    assert.equal(reply.status, 200, JSON.stringify(reply.data));
    assert.equal(reply.data.isTimed, false);
    assert.equal(countOfflineCalls(), 1);
  }
});

await test("finish records once and repeats the saved result", async () => {
  resetDatabase();
  const { solution, body } = await startedLevel();
  const wrongOwner = await call(finishLevel, { body: { ...body, clientKey: OTHER_CLIENT_KEY } });
  assert.equal(wrongOwner.status, 403);
  const wrongSeed = await call(finishLevel, { body: { ...body, seed: SEED_TEXT } });
  assert.equal(wrongSeed.data.error, "wrong_seed");
  const first = await call(finishLevel, { body });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.isTimed, true);
  assert.equal(first.data.standing, null);
  assert.ok(first.data.duration >= solution.duration);
  const repeat = await call(finishLevel, { body });
  assert.deepEqual(repeat.data, first.data);
  assert.equal(database.plays.length, 1);
  const stolen = await call(finishLevel, { body: { ...body, clientKey: OTHER_CLIENT_KEY } });
  assert.equal(stolen.data.error, "not_yours");
  const again = await call(finishLevel, { body: { ...body, playId: "22222222-2222-4222-8222-222222222222" } });
  assert.equal(again.data.error, "level_done");
});

await test("offline, forgotten and very old levels are recorded untimed", async () => {
  resetDatabase();
  const offline = await call(finishLevel, { body: offlineLevel() });
  assert.equal(offline.status, 200, JSON.stringify(offline.data));
  assert.equal(offline.data.isTimed, false);
  assert.equal(database.plays[0].game_id, null);

  resetDatabase();
  const forgotten = await call(finishLevel, { body: offlineLevel({ gameId: "00000000-0000-4000-8000-999999999999" }) });
  assert.equal(forgotten.data.isTimed, false);
  assert.equal(database.plays[0].game_id, null);

  resetDatabase();
  const { body } = await startedLevel(13 * 60 * 60);
  const old = await call(finishLevel, { body });
  assert.equal(old.data.isTimed, false);
  assert.equal(database.plays[0].game_id, body.gameId);
});

await test("finish refuses cheats and bad input", async () => {
  resetDatabase();
  const body = offlineLevel();
  const cheat = await call(finishLevel, { body: { ...body, actions: body.actions.slice(2) } });
  assert.equal(cheat.status, 422);
  assert.equal(typeof cheat.data.message, "string");
  assert.equal((await call(finishLevel, { body: { ...body, playId: "1" } })).data.error, "bad_play_id");
  assert.equal((await call(finishLevel, { body: { ...body, gameId: "1&select=*" } })).data.error, "bad_game_id");
  assert.equal((await call(finishLevel, { body: { ...body, seed: "nonsense" } })).data.error, "bad_seed");
  assert.equal(database.plays.length, 0);
});

await test("finish with a name ranks at once, and a bad name records nothing", async () => {
  resetDatabase();
  const rude = await call(finishLevel, { body: offlineLevel({ name: "sh1t" }) });
  assert.equal(rude.data.error, "rude_name");
  assert.equal((await call(finishLevel, { body: offlineLevel({ name: "" }) })).data.error, "empty_name");
  assert.equal(database.plays.length, 0);
  const ranked = await call(finishLevel, { body: offlineLevel({ name: " Ada " }) });
  assert.deepEqual(ranked.data.standing, {
    name: "Ada", bestScore: 900, bestRank: 2, total: 1500, levels: 2, totalRank: 1, topLevel: null, topLevelRank: null,
  });
  assert.equal(ranked.data.rankingError, undefined);
});

await test("a refused ranking still records the level", async () => {
  resetDatabase();
  database.nameStatus = "overlap";
  const reply = await call(finishLevel, { body: offlineLevel({ name: "Ada" }) });
  assert.equal(reply.status, 200);
  assert.equal(reply.data.standing, null);
  assert.equal(reply.data.rankingError.error, "overlap");
  assert.equal(database.plays.length, 1);
});

await test("submit returns the standing and passes on refusals", async () => {
  resetDatabase();
  const body = { playId: PLAY_ID, clientKey: CLIENT_KEY, name: "Ada" };
  const reply = await call(submitScore, { body });
  assert.equal(reply.data.standing.bestRank, 2);
  const statuses = { not_found: 404, not_yours: 403, already_submitted: 409, expired: 410, overlap: 409 };
  for (const [status, httpStatus] of Object.entries(statuses)) {
    database.nameStatus = status;
    const refused = await call(submitScore, { body });
    assert.equal(refused.status, httpStatus);
    assert.equal(refused.data.error, status);
  }
});

await test("name check", async () => {
  assert.deepEqual((await call(checkName, { body: { name: " Ada " } })).data, { name: "Ada" });
  assert.equal((await call(checkName, { body: { name: "sh1t" } })).data.error, "rude_name");
});

await test("all three leaderboards and bad choices", async () => {
  resetDatabase();
  const best = await call(listLeaderboard, { method: "GET" });
  assert.deepEqual(best.data.entries, [{ rank: 1, name: "Ada", score: 900, difficulty: "hard", level: 3 }]);
  // Matches the 30 second shared cache time.
  assert.match(best.headers["Cache-Control"], /s-maxage=30/);
  const total = await call(listLeaderboard, { method: "GET", query: { board: "total" } });
  assert.deepEqual(total.data.entries, [{ rank: 1, name: "Ada", total: 1500, levels: 2 }]);
  const level = await call(listLeaderboard, { method: "GET", query: { board: "level" } });
  assert.deepEqual(level.data.entries[1], { rank: 2, name: "Ben", level: 4 });
  // These two match the difficulty filter in the database request.
  assert.match(database.queries[database.queries.length - 1], /difficulty=eq.easy/);
  await call(listLeaderboard, { method: "GET", query: { board: "level", difficulty: "hard" } });
  assert.match(database.queries[database.queries.length - 1], /difficulty=eq.hard/);
  assert.equal((await call(listLeaderboard, { method: "GET", query: { board: "worst" } })).data.error, "bad_board");
  const badDifficulty = await call(listLeaderboard, { method: "GET", query: { board: "level", difficulty: "x" } });
  assert.equal(badDifficulty.data.error, "bad_difficulty");
});

await test("a replay is cleaned, stored once and read back", async () => {
  resetDatabase();
  const replay = createReplay("race", SEED_TEXT, false, ["Ada", "sh1t", "<script>"], [
    { player: 0, duration: honest.duration, actions: honest.actions },
  ]);
  const first = await call(createReplayLink, { body: { replay } });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  // Matches eight characters from the link id alphabet.
  assert.match(first.data.id, /^[2-9a-km-zA-HJ-NP-Z]{8}$/);
  const second = await call(createReplayLink, { body: { replay } });
  assert.equal(second.data.id, first.data.id);
  assert.equal(database.replays.length, 1);
  const read = await call(readReplayLink, { method: "GET", query: { id: first.data.id } });
  assert.equal(read.data.replay.isTimed, false);
  assert.deepEqual(read.data.replay.players, ["Ada", "Player 2", "Player 3"]);
  // Matches the word that lets a browser keep the reply for good.
  assert.match(read.headers["Cache-Control"], /immutable/);
});

await test("a long race between eight players fits in one request", async () => {
  resetDatabase();
  const solution = solve(SEED_TEXT);
  const hints = [];
  for (let hintCount = 1; hintCount <= 1000; hintCount += 1) {
    hints.push({ time: hintCount, kind: "hint" });
  }
  const actions = [...hints];
  for (const action of solution.actions) {
    actions.push({ ...action, time: action.time + 1000 });
  }
  const players = ["Ada", "Ben", "Cal", "Dee", "Eve", "Fay", "Gus", "Hal"];
  const boards = players.map((name, player) => {
    return { player, duration: actions[actions.length - 1].time, actions };
  });
  const replay = createReplay("race", SEED_TEXT, true, players, boards);
  const reply = await call(createReplayLink, { body: { replay } });
  assert.equal(reply.status, 200, JSON.stringify(reply.data));
});

await test("bad replays and ids are refused", async () => {
  for (const replay of [undefined, null, "x", {}, { version: 1 }]) {
    assert.equal((await call(createReplayLink, { body: { replay } })).status, 400);
  }
  assert.equal((await call(readReplayLink, { method: "GET", query: { id: "../x" } })).status, 400);
  const missing = await call(readReplayLink, { method: "GET", query: { id: "abcdefgh" } });
  assert.equal(missing.status, 404);
  assert.equal(missing.headers["Cache-Control"], "no-store");
});

await test("a database failure answers 502", async () => {
  database.isBroken = true;
  const realConsoleError = console.error;
  // Keeps the expected error log out of the test output.
  console.error = () => {
    return undefined;
  };
  const reply = await call(listLeaderboard, { method: "GET" });
  console.error = realConsoleError;
  assert.equal(reply.status, 502);
  assert.equal(reply.data.error, "upstream");
});

console.log(`${passedCount} tests passed`);
