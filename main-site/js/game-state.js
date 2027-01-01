// One board being played: where the line is, and what each move does to it.
// No page code here. The game, the replay, the party host and the server all
// play moves through this file, so they always agree on what happened.
//
// A move is called an action:
//   { time, kind: "start", square }  a new stroke: the line goes to this square
//   { time, kind: "move", square }   the same stroke goes on to this square
//   { time, kind: "undo" }           takes back the last stroke
//   { time, kind: "hint" }           cuts a wrong line back, or shows the way on
// `time` is milliseconds since the game started.
//
// The line goes on to a neighbouring square, or back to a square it has already
// been over, which takes off everything after that square.

// The most actions one board may have. Far more than any real game needs.
export const MOST_ACTIONS = 8000;

// How many squares a hint shows ahead of the line.
const HINT_LENGTH = 3;

// The line on a puzzle's board, with everything needed to change it.
export class GameState {
  // Starts with the line on number 1.
  constructor(puzzle) {
    this.puzzle = puzzle;
    this.squareCount = puzzle.boardSize * puzzle.boardSize;
    this.line = [puzzle.numberSquares[0]];
    // One earlier line for every stroke, so undo has no limit.
    this.earlierLines = [];
    // Whether the next "move" belongs to a stroke that undo already knows.
    this.isStrokeOpen = false;
    this.actions = [];
    this.hintsUsed = 0;
    // The squares the last hint shows, starting at the end of the line.
    this.hintedSquares = [];
    // Whether the last hint cut the line back.
    this.hintCutLine = false;
    // Milliseconds spent on the way to each number, tries included. The first
    // entry is the way from 1 to 2.
    this.turnTimes = new Array(puzzle.numberSquares.length - 1).fill(0);
    this.isSolved = false;
  }

  // The square at the end of the line.
  getEndSquare() {
    return this.line[this.line.length - 1];
  }

  // How many numbers the line has reached. Always at least 1.
  countReachedNumbers() {
    return this.puzzle.numberSquares.filter((square) => {
      return this.line.includes(square);
    }).length;
  }

  // Whether the line has come to the last number too early.
  isStuckAtLastNumber() {
    const { numberSquares } = this.puzzle;
    return !this.isSolved && this.getEndSquare() === numberSquares[numberSquares.length - 1];
  }

  // Whether the line can go on to this square from its end.
  canExtendTo(square) {
    const { neighbours, numberSquares } = this.puzzle;
    if (!neighbours[this.getEndSquare()].includes(square)) {
      return false;
    }
    if (this.line.includes(square) || this.isStuckAtLastNumber()) {
      return false;
    }
    const numberIndex = numberSquares.indexOf(square);
    return numberIndex === -1 || numberIndex === this.countReachedNumbers();
  }

  // Whether the line can go to this square, on or back.
  canMoveTo(square) {
    if (this.line.includes(square)) {
      return square !== this.getEndSquare();
    }
    return this.canExtendTo(square);
  }

  // Whether the line can go on to one square and from there to the next.
  canGoThrough(squareBetween, square) {
    if (!this.canExtendTo(squareBetween)) {
      return false;
    }
    const trial = this.copyForTrial();
    trial.line.push(squareBetween);
    return trial.canExtendTo(square);
  }

  // Another board with the same line, to try moves on without changing this one.
  copyForTrial() {
    const trial = new GameState(this.puzzle);
    trial.line = this.line.slice();
    return trial;
  }

  // The squares from the end of the line straight to this one, or an empty list
  // if it is not in line with the end or something is in the way.
  findStraightWay(square) {
    const { boardSize } = this.puzzle;
    const endSquare = this.getEndSquare();
    const isSameRow = Math.floor(square / boardSize) === Math.floor(endSquare / boardSize);
    const isSameColumn = square % boardSize === endSquare % boardSize;
    if (square === endSquare || (!isSameRow && !isSameColumn)) {
      return [];
    }
    let step = boardSize;
    if (isSameRow) {
      step = 1;
    }
    if (square < endSquare) {
      step = -step;
    }
    const trial = this.copyForTrial();
    const way = [];
    while (trial.getEndSquare() !== square) {
      const nextSquare = trial.getEndSquare() + step;
      if (!trial.canExtendTo(nextSquare)) {
        return [];
      }
      trial.line.push(nextSquare);
      way.push(nextSquare);
    }
    return way;
  }

  // Whether there is a stroke to take back.
  canUndo() {
    return !this.isSolved && this.earlierLines.some((earlierLine) => {
      return !this.isSameLine(earlierLine);
    });
  }

  // Whether a line is the same as the one on the board.
  isSameLine(otherLine) {
    return otherLine.join() === this.line.join();
  }

  // Plays one action. Returns false, changing nothing, if it is not allowed.
  applyAction(action) {
    if (this.isSolved || this.actions.length >= MOST_ACTIONS) {
      return false;
    }
    const reachedBefore = this.countReachedNumbers();
    let wasPlayed = false;
    if (action.kind === "start" || action.kind === "move") {
      wasPlayed = this.moveLine(action.square, action.kind === "start");
    } else if (action.kind === "undo") {
      wasPlayed = this.undoLastStroke();
    } else if (action.kind === "hint") {
      wasPlayed = this.giveHint();
    }
    if (!wasPlayed) {
      return false;
    }
    if (action.kind !== "hint") {
      this.hintedSquares = [];
      this.hintCutLine = false;
    }
    this.addTurnTime(action.time, reachedBefore);
    this.actions.push(action);
    this.isSolved = this.line.length === this.squareCount;
    return true;
  }

  // Adds the time since the last action to the number the player was after.
  addTurnTime(time, reachedNumbers) {
    let previousTime = 0;
    if (this.actions.length > 0) {
      previousTime = this.actions[this.actions.length - 1].time;
    }
    // With every number reached there is no next one, so it counts for the last.
    const turnIndex = Math.min(reachedNumbers, this.turnTimes.length) - 1;
    this.turnTimes[turnIndex] += time - previousTime;
  }

  // Keeps a copy of the line for undo, taken before a change.
  rememberLine() {
    this.earlierLines.push(this.line.slice());
  }

  // Takes the line to a square, on or back.
  moveLine(square, startsStroke) {
    if (!this.canMoveTo(square)) {
      return false;
    }
    if (startsStroke || !this.isStrokeOpen) {
      this.rememberLine();
      this.isStrokeOpen = true;
    }
    const lineIndex = this.line.indexOf(square);
    if (lineIndex === -1) {
      this.line.push(square);
    } else {
      this.line = this.line.slice(0, lineIndex + 1);
    }
    return true;
  }

  // Goes back to the line before the last stroke that changed it.
  undoLastStroke() {
    if (!this.canUndo()) {
      return false;
    }
    let earlierLine = this.earlierLines.pop();
    while (this.isSameLine(earlierLine)) {
      earlierLine = this.earlierLines.pop();
    }
    this.line = earlierLine;
    this.isStrokeOpen = false;
    return true;
  }

  // How many squares of the line are right, counted from its start.
  countRightSquares() {
    const { answerPath } = this.puzzle;
    let rightCount = 0;
    while (rightCount < this.line.length && this.line[rightCount] === answerPath[rightCount]) {
      rightCount += 1;
    }
    return rightCount;
  }

  // Cuts the line back to where it was right. If nothing is wrong, shows the
  // next few squares instead.
  giveHint() {
    this.hintsUsed += 1;
    this.isStrokeOpen = false;
    const rightCount = this.countRightSquares();
    this.hintCutLine = rightCount < this.line.length;
    if (this.hintCutLine) {
      this.rememberLine();
      this.line = this.line.slice(0, rightCount);
      this.hintedSquares = [];
    } else {
      // Starts one square back, on the end of the line, so the way joins it.
      this.hintedSquares = this.puzzle.answerPath.slice(rightCount - 1, rightCount + HINT_LENGTH);
    }
    return true;
  }
}

// Plays a list of actions on a new board. With `actionCount`, stops after that
// many, which is how a replay shows one moment of a game.
export function playActions(puzzle, actions, actionCount = actions.length) {
  const state = new GameState(puzzle);
  for (const action of actions.slice(0, actionCount)) {
    if (!state.applyAction(action)) {
      break;
    }
  }
  return state;
}
