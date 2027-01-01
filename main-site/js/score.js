// What a game is worth. The page shows it and the server works it out again
// from the moves, so a browser can never simply claim a score.
//
// The score grows with:
//   progress      each number reached is worth more than the one before it
//   each turn     a number reached soon after the last one earns up to half again
//   difficulty    bigger boards multiply every point
//   the level     1% more for each level climbed, up to double
//   the game      finishing adds a bonus, and finishing fast up to triples it
// Hints take a quarter off each, down to a quarter of the score.
// A level dealt without a connection earns no turn or speed bonus, because
// nobody else saw its clock.
// Only whole numbers are used, so every device gets the same answer.

// Points multiplier, in percent, and the time in seconds within which a board
// earns its whole speed bonus.
const BOARD_RULES = {
  5: { sizePercent: 100, fullSpeedSeconds: 8 },
  6: { sizePercent: 150, fullSpeedSeconds: 14 },
  7: { sizePercent: 210, fullSpeedSeconds: 22 },
  8: { sizePercent: 280, fullSpeedSeconds: 34 },
};

// Number 2 earns this, number 3 twice this, and so on.
const POINTS_PER_NUMBER_STEP = 10;
const FINISH_POINTS = 200;

// A turn is the time spent on the way from one number to the next, wrong tries
// included, so racing through a guess and starting again does not pay.
const MOST_TURN_BONUS_PERCENT = 50;
const FAST_TURN_MILLISECONDS = 1500;
const SLOW_TURN_MILLISECONDS = 20000;

const MOST_SPEED_BONUS_PERCENT = 200;
const MOST_LEVEL_BONUS_PERCENT = 100;
const HINT_COST_PERCENT = 25;
const LEAST_HINT_PERCENT = 25;
const MILLISECONDS_PER_SECOND = 1000;

// The percentage a score is multiplied by for how far the player has climbed:
// 100 on level 1, then more.
function getLevelPercent(level) {
  return 100 + Math.min(MOST_LEVEL_BONUS_PERCENT, level - 1);
}

// The extra percentage for one turn: all of it when fast, none when slow, and
// evenly in between.
function getTurnBonusPercent(turnMilliseconds) {
  if (turnMilliseconds <= FAST_TURN_MILLISECONDS) {
    return MOST_TURN_BONUS_PERCENT;
  }
  if (turnMilliseconds >= SLOW_TURN_MILLISECONDS) {
    return 0;
  }
  const timeLeft = SLOW_TURN_MILLISECONDS - turnMilliseconds;
  return Math.floor((MOST_TURN_BONUS_PERCENT * timeLeft) / (SLOW_TURN_MILLISECONDS - FAST_TURN_MILLISECONDS));
}

// The extra percentage for the whole game's time.
function getSpeedBonusPercent(boardSize, gameMilliseconds) {
  const fullSpeedMilliseconds = BOARD_RULES[boardSize].fullSpeedSeconds * MILLISECONDS_PER_SECOND;
  if (gameMilliseconds <= fullSpeedMilliseconds) {
    return MOST_SPEED_BONUS_PERCENT;
  }
  return Math.floor((MOST_SPEED_BONUS_PERCENT * fullSpeedMilliseconds) / gameMilliseconds);
}

// Works out the score of a board. `gameMilliseconds` is how long the game took
// and only matters once the board is solved. `isTimed` is false for a level
// dealt without a connection.
// The live score counts every number the line has reached, right or wrong, so
// watching it never gives the answer away.
export function calculateScore(state, gameMilliseconds, level, isTimed) {
  const { boardSize } = state.puzzle;
  const turnsFinished = state.countReachedNumbers() - 1;
  let numberPoints = 0;
  let turnPoints = 0;
  for (let turnIndex = 0; turnIndex < turnsFinished; turnIndex += 1) {
    const points = POINTS_PER_NUMBER_STEP * (turnIndex + 1);
    numberPoints += points;
    if (isTimed) {
      turnPoints += Math.floor((points * getTurnBonusPercent(state.turnTimes[turnIndex])) / 100);
    }
  }

  let finishPoints = 0;
  let speedBonusPercent = 0;
  if (state.isSolved) {
    finishPoints = FINISH_POINTS;
    if (isTimed) {
      speedBonusPercent = getSpeedBonusPercent(boardSize, gameMilliseconds);
    }
  }
  const { sizePercent } = BOARD_RULES[boardSize];
  const levelPercent = getLevelPercent(level);
  const hintPercent = Math.max(LEAST_HINT_PERCENT, 100 - HINT_COST_PERCENT * state.hintsUsed);

  const sizedPoints = Math.floor(((numberPoints + turnPoints + finishPoints) * sizePercent) / 100);
  const levelPoints = Math.floor((sizedPoints * levelPercent) / 100);
  const speedPoints = Math.floor((levelPoints * speedBonusPercent) / 100);
  const total = Math.floor(((levelPoints + speedPoints) * hintPercent) / 100);
  return { total, levelPercent, speedBonusPercent, hintPercent };
}
