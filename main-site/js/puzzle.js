// Makes puzzles. A puzzle is a square board with some numbered squares and some
// walls, where exactly one line goes from 1 through every number in order and
// over every square.
//
// How one is made: a random path through every square is drawn first, and a few
// of its squares are numbered, always with both ends among them. Then a search
// looks for any other way to fill the board and puts a wall across it, until
// the first path is the only way left. Of several tries, the puzzle with the
// fewest walls is kept.
//
// A puzzle:
//   boardSize      squares along each side
//   numberSquares  the square of each number, in order from 1
//   walls          pairs of neighbouring squares with a wall between them
//   neighbours     for each square, the squares a line can go to from it
//   answerPath     every square in the order the answer visits them
// Squares are counted from 0 at the top left, along each row in turn.

// The fewest and most numbers on a board of each size.
const NUMBER_COUNTS = {
  5: { fewest: 5, most: 6 },
  6: { fewest: 6, most: 8 },
  7: { fewest: 8, most: 10 },
  8: { fewest: 10, most: 13 },
};

const TRIES_PER_PUZZLE = 8;
// Steps along the path from one number to the next, at least.
const LEAST_STEPS_BETWEEN_NUMBERS = 2;
// The search gives up on a board after this many steps, and another is tried.
const MOST_SEARCH_STEPS = 6000;
// How many answers to look at when choosing where a wall helps most.
const ANSWERS_TO_COMPARE = 8;
// How long the path is shuffled for, for each square on the board.
const SHUFFLES_PER_SQUARE = 12;
// An empty square needs a way in and a way out.
const LEAST_OPEN_SIDES = 2;

// The squares next to each square: above, right, below and left.
function findNeighbours(boardSize) {
  const squareCount = boardSize * boardSize;
  const neighbours = [];
  for (let square = 0; square < squareCount; square += 1) {
    const columnIndex = square % boardSize;
    const nextSquares = [];
    if (square >= boardSize) {
      nextSquares.push(square - boardSize);
    }
    if (columnIndex < boardSize - 1) {
      nextSquares.push(square + 1);
    }
    if (square + boardSize < squareCount) {
      nextSquares.push(square + boardSize);
    }
    if (columnIndex > 0) {
      nextSquares.push(square - 1);
    }
    neighbours.push(nextSquares);
  }
  return neighbours;
}

// Looks for every line that solves a puzzle, by trying each way on from each
// square and stepping back when it cannot work.
class AnswerSearch {
  // Needs only the puzzle's `neighbours` and `numberSquares`. Stops once it has
  // found `mostAnswers`.
  constructor(puzzle, mostAnswers) {
    this.neighbours = puzzle.neighbours;
    this.squareCount = puzzle.neighbours.length;
    this.mostAnswers = mostAnswers;
    this.lastSquare = puzzle.numberSquares[puzzle.numberSquares.length - 1];
    // The place of each numbered square in the order, or -1 without a number.
    this.numberIndexes = new Array(this.squareCount).fill(-1);
    puzzle.numberSquares.forEach((square, numberIndex) => {
      this.numberIndexes[square] = numberIndex;
    });
    this.isUsed = new Array(this.squareCount).fill(false);
    this.path = [puzzle.numberSquares[0]];
    this.isUsed[this.path[0]] = true;
    this.answers = [];
    this.stepCount = 0;
  }

  // Runs the search. Returns a list of answers, or null if it took too long.
  run() {
    this.extendFrom(1);
    if (this.stepCount > MOST_SEARCH_STEPS) {
      return null;
    }
    return this.answers;
  }

  // Tries every way on from the end of the path. `nextNumberIndex` is the
  // number that has to be reached next.
  extendFrom(nextNumberIndex) {
    if (this.answers.length >= this.mostAnswers || this.stepCount > MOST_SEARCH_STEPS) {
      return;
    }
    this.stepCount += 1;
    const endSquare = this.path[this.path.length - 1];
    if (this.path.length === this.squareCount) {
      this.answers.push(this.path.slice());
      return;
    }
    if (endSquare === this.lastSquare || !this.canStillBeFilled(endSquare)) {
      return;
    }
    for (const square of this.neighbours[endSquare]) {
      const numberIndex = this.numberIndexes[square];
      const hasNumber = numberIndex >= 0;
      if (this.isUsed[square] || (hasNumber && numberIndex !== nextNumberIndex)) {
        continue;
      }
      this.isUsed[square] = true;
      this.path.push(square);
      if (hasNumber) {
        this.extendFrom(nextNumberIndex + 1);
      } else {
        this.extendFrom(nextNumberIndex);
      }
      this.path.pop();
      this.isUsed[square] = false;
    }
  }

  // Whether the empty squares can all be reached from the end of the path, and
  // none of them is a dead end. Only the last number may be one.
  canStillBeFilled(endSquare) {
    if (this.countReachableSquares(endSquare) < this.squareCount - this.path.length) {
      return false;
    }
    for (let square = 0; square < this.squareCount; square += 1) {
      if (this.isUsed[square] || square === this.lastSquare) {
        continue;
      }
      let openSides = 0;
      for (const neighbour of this.neighbours[square]) {
        if (!this.isUsed[neighbour] || neighbour === endSquare) {
          openSides += 1;
        }
      }
      if (openSides < LEAST_OPEN_SIDES) {
        return false;
      }
    }
    return true;
  }

  // How many empty squares are joined to the end of the path.
  countReachableSquares(endSquare) {
    const wasSeen = new Array(this.squareCount).fill(false);
    const squaresToVisit = [endSquare];
    let reachableCount = 0;
    while (squaresToVisit.length > 0) {
      const visitedSquare = squaresToVisit.pop();
      for (const neighbour of this.neighbours[visitedSquare]) {
        if (!this.isUsed[neighbour] && !wasSeen[neighbour]) {
          wasSeen[neighbour] = true;
          reachableCount += 1;
          squaresToVisit.push(neighbour);
        }
      }
    }
    return reachableCount;
  }
}

// Every answer to a puzzle, up to `mostAnswers`, or null if that took too long.
export function findAnswers(puzzle, mostAnswers) {
  return new AnswerSearch(puzzle, mostAnswers).run();
}

// A path that goes to and fro over the board, one row at a time.
function createRowByRowPath(boardSize) {
  const path = [];
  for (let rowIndex = 0; rowIndex < boardSize; rowIndex += 1) {
    for (let step = 0; step < boardSize; step += 1) {
      let columnIndex = step;
      // Every second row is walked from right to left.
      if (rowIndex % 2 === 1) {
        columnIndex = boardSize - 1 - step;
      }
      path.push(rowIndex * boardSize + columnIndex);
    }
  }
  return path;
}

// Turns part of a path round, so that it is walked the other way.
function reversePart(path, firstIndex, lastIndex) {
  const part = path.slice(firstIndex, lastIndex + 1).reverse();
  path.splice(firstIndex, part.length, ...part);
}

// A random path through every square. One end of the path at a time reaches out
// to a neighbour that is already on it, and the part in between turns round,
// which leaves a different path through the same squares.
function createRandomPath(boardSize, neighbours, random) {
  const path = createRowByRowPath(boardSize);
  const lastIndex = path.length - 1;
  for (let shuffle = 0; shuffle < path.length * SHUFFLES_PER_SQUARE; shuffle += 1) {
    // Either end of the path is as likely to move as the other.
    const movesStart = random() < 0.5;
    let endSquare = path[lastIndex];
    if (movesStart) {
      endSquare = path[0];
    }
    const choices = neighbours[endSquare];
    const chosenSquare = choices[Math.floor(random() * choices.length)];
    const chosenIndex = path.indexOf(chosenSquare);
    if (movesStart && chosenIndex > 1) {
      reversePart(path, 0, chosenIndex - 1);
    } else if (!movesStart && chosenIndex < lastIndex - 1) {
      reversePart(path, chosenIndex + 1, lastIndex);
    }
  }
  return path;
}

// Chooses which squares of the path get a number. The first and last always do,
// and the spare steps are shared out at random between the numbers.
function chooseNumberSquares(path, numberCount, random) {
  const gaps = new Array(numberCount - 1).fill(LEAST_STEPS_BETWEEN_NUMBERS);
  let spareSteps = path.length - 1 - LEAST_STEPS_BETWEEN_NUMBERS * gaps.length;
  while (spareSteps > 0) {
    gaps[Math.floor(random() * gaps.length)] += 1;
    spareSteps -= 1;
  }
  let pathIndex = 0;
  const numberSquares = [path[0]];
  for (const gap of gaps) {
    pathIndex += gap;
    numberSquares.push(path[pathIndex]);
  }
  return numberSquares;
}

// A name for the edge between two squares, the same whichever way round they
// are given.
function nameEdge(firstSquare, secondSquare) {
  return `${Math.min(firstSquare, secondSquare)}-${Math.max(firstSquare, secondSquare)}`;
}

// The edges a path crosses, by name.
function listEdges(path) {
  const edges = [];
  for (let pathIndex = 1; pathIndex < path.length; pathIndex += 1) {
    edges.push(nameEdge(path[pathIndex - 1], path[pathIndex]));
  }
  return edges;
}

// The edge that the most unwanted answers cross and the wanted one does not.
// Returns its two squares.
function findBestWall(answers, answerPath) {
  const wantedEdges = new Set(listEdges(answerPath));
  const timesCrossed = new Map();
  for (const answer of answers) {
    for (const edge of listEdges(answer)) {
      if (wantedEdges.has(edge)) {
        continue;
      }
      let count = 0;
      if (timesCrossed.has(edge)) {
        count = timesCrossed.get(edge);
      }
      timesCrossed.set(edge, count + 1);
    }
  }
  let bestEdge = "";
  let mostTimes = 0;
  for (const [edge, count] of timesCrossed) {
    if (count > mostTimes) {
      bestEdge = edge;
      mostTimes = count;
    }
  }
  return bestEdge.split("-").map(Number);
}

// Puts a wall between two neighbouring squares.
function addWall(puzzle, [firstSquare, secondSquare]) {
  const { neighbours } = puzzle;
  neighbours[firstSquare] = neighbours[firstSquare].filter((square) => {
    return square !== secondSquare;
  });
  neighbours[secondSquare] = neighbours[secondSquare].filter((square) => {
    return square !== firstSquare;
  });
  puzzle.walls.push([firstSquare, secondSquare]);
}

// Makes one puzzle with a single answer, or null if it needs `tooManyWalls` or
// more, or is too hard to check.
function tryPuzzle(boardSize, tooManyWalls, random) {
  const neighbours = findNeighbours(boardSize);
  const answerPath = createRandomPath(boardSize, neighbours, random);
  const { fewest, most } = NUMBER_COUNTS[boardSize];
  // Any count from the fewest to the most, both included.
  const numberCount = fewest + Math.floor(random() * (most - fewest + 1));
  const numberSquares = chooseNumberSquares(answerPath, numberCount, random);
  const puzzle = { boardSize, numberSquares, walls: [], neighbours, answerPath };
  for (;;) {
    const answers = findAnswers(puzzle, ANSWERS_TO_COMPARE);
    if (answers === null) {
      return null;
    }
    if (answers.length === 1) {
      return puzzle;
    }
    if (puzzle.walls.length + 1 >= tooManyWalls) {
      return null;
    }
    addWall(puzzle, findBestWall(answers, answerPath));
  }
}

// Makes a puzzle. `random` gives numbers from 0 up to 1, and the same numbers
// always make the same puzzle.
export function createPuzzle(boardSize, random) {
  let bestPuzzle = null;
  let fewestWalls = Infinity;
  let tryCount = 0;
  while (tryCount < TRIES_PER_PUZZLE || bestPuzzle === null) {
    tryCount += 1;
    const puzzle = tryPuzzle(boardSize, fewestWalls, random);
    if (puzzle !== null) {
      bestPuzzle = puzzle;
      fewestWalls = puzzle.walls.length;
    }
  }
  return bestPuzzle;
}
