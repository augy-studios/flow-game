// The end of a game: a moment to enjoy the finished board, then the result at
// the top of the screen with the button to play on. The replay waits below it.

import { openReplay } from "./replay-player.js";
import { revealResult, showResult } from "./result-panel.js";
import { getElement } from "./ui.js";

// How long a solved board stays lit up, which leaves time for the shimmer that
// flow-line.js sends along the line.
const SOLVED_BOARD_MILLISECONDS = 1700;

let revealTimer = null;

// Wires up the ending. Runs once.
export function startGameEnding() {
  // Another screen or another game has opened, so this ending is over.
  document.addEventListener("uwuflow:view", () => {
    clearTimeout(revealTimer);
  });
}

// Shows how a game ended. `result` is what showResult takes, without the replay.
// `openedReplay` is what readReplay returns, and `boardIndex` is whose board of a
// race to play first. With `isJustSolved` the board stays on show for a moment.
export function showEnding({ result, openedReplay, kindText, boardIndex = 0, isJustSolved }) {
  clearTimeout(revealTimer);
  showResult({ ...result, replay: openedReplay.replay });
  getElement("leaveGameButton").disabled = true;

  // Puts the result on the screen, and the replay under it.
  function revealEnding() {
    revealResult({ isAboveReplay: true });
    getElement("liveStandingsList").replaceChildren();
    const hasMoves = openedReplay.boards.some((board) => {
      return board.actions.length > 0;
    });
    // A game given up before the first move has nothing to watch.
    getElement("gameArea").hidden = !hasMoves;
    if (hasMoves) {
      openReplay(openedReplay, kindText, { boardIndex, waitsToBeSeen: true });
    }
    window.scrollTo(0, 0);
  }

  if (isJustSolved) {
    revealTimer = setTimeout(revealEnding, SOLVED_BOARD_MILLISECONDS);
  } else {
    revealEnding();
  }
}
