// The panel for a game that is over: the score, what to play next, and the seed
// and the replay to share.

import { copyText, getElement } from "./ui.js";
import { setReplayToShare } from "./share-replay.js";

const COPIED_MILLISECONDS = 1800;

let seedText = "";
let copiedTimer = null;
// What the play again button does for this result.
let onPlayAgain = null;

// Fills in a finished game's result. revealResult puts it on the screen.
// `playAgainLabel` is empty when there is
// nothing to play next, as for a guest in a party.
export function showResult({ title, scoreText, detailText, replay, playAgainLabel, whenPlayingAgain }) {
  getElement("resultTitle").textContent = title;
  getElement("resultScore").textContent = scoreText;
  getElement("resultDetails").textContent = detailText;
  getElement("playAgainLabel").textContent = playAgainLabel;
  getElement("playAgainButton").hidden = playAgainLabel === "";
  onPlayAgain = whenPlayingAgain;
  seedText = replay.seed;
  clearTimeout(copiedTimer);
  getElement("resultSeed").textContent = `Seed ${seedText}`;
  setReplayToShare(replay);
  getElement("submitForm").hidden = true;
  getElement("submitMessage").textContent = "";
  // A party fills this in again after the result is shown.
  getElement("resultStandings").hidden = true;
}

// Puts the result on the screen: above the replay after a game, and under it for
// a shared replay, which somebody came to watch.
export function revealResult({ isAboveReplay }) {
  const panel = getElement("resultPanel");
  panel.classList.toggle("is-above-replay", isAboveReplay);
  if (isAboveReplay) {
    getElement("gameArea").before(panel);
  } else {
    getElement("gameArea").after(panel);
  }
  panel.hidden = false;
  // The focus goes to what most players want next. A screen reader reads the
  // result out with it.
  let focusTarget = getElement("playAgainButton");
  if (!isAboveReplay || focusTarget.hidden) {
    focusTarget = getElement("resultTitle");
  }
  focusTarget.focus({ preventScroll: true });
}

// Wires up the buttons that every result has.
export function startResultPanel() {
  getElement("playAgainButton").addEventListener("click", () => {
    onPlayAgain();
  });
  getElement("copySeedButton").addEventListener("click", async () => {
    let message = "Could not copy";
    if (await copyText(seedText)) {
      message = "Seed copied";
    }
    const resultSeed = getElement("resultSeed");
    resultSeed.textContent = message;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      resultSeed.textContent = `Seed ${seedText}`;
    }, COPIED_MILLISECONDS);
  });
}
