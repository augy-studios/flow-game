// Draws the board and turns drags, taps and keys into actions. It draws what
// the GameState says and asks it where the line may go, but it never changes
// it: the game does that when it gets the action.
//
// Everything is drawn as SVG, where one square is one unit wide, so it stays
// sharp at any size. Colours come from theme.css.

import { vibrateForNumber, vibrateForSolved, vibrateForTouch } from "./haptics.js";
import { isModalOpen } from "./ui.js";

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

const SMALLEST_SQUARE_PIXELS = 34;
const LARGEST_SQUARE_PIXELS = 92;
// Room kept under the board for the buttons.
const SPACE_UNDER_BOARD_PIXELS = 84;
// The space between the last square and the edge of the board.
const BOARD_PADDING_PIXELS = 6;

// Sizes inside the drawing, in squares.
// From the edge of a square to its middle.
const HALF_SQUARE = 0.5;
const DROP_RADIUS = 0.4;
const NUMBER_DROP_RADIUS = 0.43;
const NECK_HALF_WIDTH = 0.19;
const NUMBER_RING_RADIUS = 0.28;
const EMPTY_DOT_RADIUS = 0.15;
// How many line colours theme.css has, from the left of the board to the right.
const LINE_COLOUR_COUNT = 8;
// The neck leaves the drop about 50 degrees round from its front. These are
// the cosine and sine of that angle.
const NECK_LEAVING_COSINE = 0.645;
const NECK_LEAVING_SINE = 0.764;
// Places the bend of the neck's curve where the drop's edge would meet the
// thin part.
const NECK_BEND_RATIO = 1.185;
// A neck ends just past the edge of its square, so the two halves overlap.
const NECK_END = 0.505;
// Decimal places kept in the neck's coordinates.
const COORDINATE_DECIMALS = 3;

// While dragging, a square counts once the finger is this close to its middle,
// so that brushing a corner does nothing.
const DRAG_REACH = 0.42;
// Dragging back over this many squares at the end of the line takes them off.
// Crossing an older part of the line does nothing.
const DRAG_BACK_SQUARES = 3;
// A long move of the pointer is checked this many times for each square.
const DRAG_CHECKS_PER_SQUARE = 4;
const BLOCKED_MILLISECONDS = 350;

// The change in row and column for each arrow key.
const ARROW_STEPS = {
  ArrowLeft: { rows: 0, columns: -1 },
  ArrowRight: { rows: 0, columns: 1 },
  ArrowUp: { rows: -1, columns: 0 },
  ArrowDown: { rows: 1, columns: 0 },
};

// Makes one SVG element with the given attributes.
function createSvgElement(name, attributes) {
  const element = document.createElementNS(SVG_NAMESPACE, name);
  for (const [attributeName, value] of Object.entries(attributes)) {
    element.setAttribute(attributeName, value);
  }
  return element;
}

// The board on the page. It knows nothing about scores or who is playing.
export class BoardView {
  // `onAction` is called with { kind, square } for each square the line should
  // go to, and with { kind } for the undo and hint keys.
  constructor(holder, onAction) {
    this.holder = holder;
    this.onAction = onAction;
    this.puzzle = null;
    this.state = null;
    this.canPlay = false;
    this.squarePixels = 0;
    this.drag = null;
    this.blockedTimer = null;

    this.board = document.createElement("div");
    this.board.className = "board";
    this.board.tabIndex = 0;
    this.board.setAttribute("role", "application");
    // Tells a screen reader where the line is after each key.
    this.status = document.createElement("p");
    this.status.className = "visually-hidden";
    this.status.setAttribute("aria-live", "polite");
    holder.append(this.board, this.status);
    this.listen();
  }

  // Puts a new board on the page.
  setPuzzle(puzzle) {
    const { boardSize, numberSquares } = puzzle;
    this.puzzle = puzzle;
    this.state = null;
    this.drag = null;
    clearTimeout(this.blockedTimer);
    this.status.textContent = "";
    this.board.setAttribute(
      "aria-label",
      `Flow board, ${boardSize} by ${boardSize}, with numbers 1 to ${numberSquares.length}. Arrow keys move the line, Backspace undoes.`,
    );

    const drawing = createSvgElement("svg", { viewBox: `0 0 ${boardSize} ${boardSize}`, "aria-hidden": "true" });
    this.blockedMark = createSvgElement("rect", { class: "blocked-mark", width: 1, height: 1 });
    this.lineLayer = createSvgElement("g", { class: "line-layer" });
    this.hintPath = createSvgElement("path", { class: "hint-path" });
    this.dots = this.createDots();
    this.numbers = this.createNumbers();
    drawing.append(
      this.blockedMark,
      createSvgElement("path", { class: "grid-lines", d: this.describeGrid() }),
      ...this.dots.values(),
      this.lineLayer,
      this.hintPath,
      createSvgElement("path", { class: "walls", d: this.describeWalls() }),
      ...this.numbers,
    );
    this.board.replaceChildren(drawing);
    this.fitToScreen();
  }

  // The middle of a square, in squares from the top left corner.
  getMiddle(square) {
    const { boardSize } = this.puzzle;
    const columnIndex = square % boardSize;
    const rowIndex = Math.floor(square / boardSize);
    return { left: columnIndex + HALF_SQUARE, top: rowIndex + HALF_SQUARE };
  }

  // The thin lines between the squares.
  describeGrid() {
    const { boardSize } = this.puzzle;
    let path = "";
    for (let position = 1; position < boardSize; position += 1) {
      path += `M${position} 0V${boardSize}M0 ${position}H${boardSize}`;
    }
    return path;
  }

  // The thick bars between squares the line cannot cross.
  describeWalls() {
    let path = "";
    for (const [firstSquare, secondSquare] of this.puzzle.walls) {
      const first = this.getMiddle(firstSquare);
      const second = this.getMiddle(secondSquare);
      const left = (first.left + second.left) / 2;
      const top = (first.top + second.top) / 2;
      // Each bar is one square long: down between squares side by side, and
      // across between squares one above the other.
      if (first.top === second.top) {
        path += `M${left} ${top - HALF_SQUARE}v1`;
      } else {
        path += `M${left - HALF_SQUARE} ${top}h1`;
      }
    }
    return path;
  }

  // A small ring for every square without a number, by square.
  createDots() {
    const dots = new Map();
    for (const square of this.puzzle.answerPath) {
      if (!this.puzzle.numberSquares.includes(square)) {
        const middle = this.getMiddle(square);
        const dot = createSvgElement("circle", {
          class: "empty-dot",
          cx: middle.left,
          cy: middle.top,
          r: EMPTY_DOT_RADIUS,
        });
        dots.set(square, dot);
      }
    }
    return dots;
  }

  // The numbers, each in a ring, in order.
  createNumbers() {
    return this.puzzle.numberSquares.map((square, numberIndex) => {
      const middle = this.getMiddle(square);
      const group = createSvgElement("g", { class: "number" });
      const ring = createSvgElement("circle", { cx: middle.left, cy: middle.top, r: NUMBER_RING_RADIUS });
      const text = createSvgElement("text", { x: middle.left, y: middle.top });
      text.textContent = numberIndex + 1;
      group.append(ring, text);
      return group;
    });
  }

  // Makes the squares as large as the width and height allow, in whole pixels
  // so that every line is sharp.
  fitToScreen() {
    if (this.puzzle === null || this.holder.clientWidth === 0) {
      return;
    }
    const { boardSize } = this.puzzle;
    const topOfBoard = this.holder.getBoundingClientRect().top + window.scrollY;
    const width = this.holder.clientWidth - 2 * BOARD_PADDING_PIXELS;
    const height = window.innerHeight - topOfBoard - SPACE_UNDER_BOARD_PIXELS;
    const largestThatFits = Math.floor(Math.min(width, height) / boardSize);
    const widestThatFits = Math.floor(width / boardSize);
    // On a very short screen the page scrolls rather than the board shrinking
    // until it cannot be drawn on.
    const comfortable = Math.max(largestThatFits, Math.min(SMALLEST_SQUARE_PIXELS, widestThatFits));
    this.squarePixels = Math.min(LARGEST_SQUARE_PIXELS, comfortable);
    this.board.style.setProperty("--drawing-size", `${this.squarePixels * boardSize}px`);
  }

  // Shows a GameState. `mistakeSquares` are squares of the line to point out as
  // wrong.
  show(state, mistakeSquares = []) {
    this.state = state;
    this.blockedMark.classList.remove("is-shown");
    this.board.classList.toggle("is-solved", state.isSolved);
    for (const [square, dot] of this.dots) {
      dot.classList.toggle("is-covered", state.line.includes(square));
    }
    const nextNumberIndex = state.countReachedNumbers();
    this.numbers.forEach((number, numberIndex) => {
      number.classList.toggle("is-reached", numberIndex < nextNumberIndex);
      number.classList.toggle("is-next", numberIndex === nextNumberIndex);
    });
    this.lineLayer.replaceChildren(
      ...state.line.map((square, lineIndex) => {
        return this.createLineSquare(square, lineIndex, mistakeSquares.includes(square));
      }),
    );
    this.hintPath.setAttribute("d", this.describeHint());
    if (this.canPlay && this.drag === null) {
      this.status.textContent = this.describeLine();
    }
  }

  // One square of the line: a drop, with half of the neck towards the square
  // before it and half of the neck towards the one after it.
  createLineSquare(square, lineIndex, isMistake) {
    const { boardSize, numberSquares } = this.puzzle;
    const { line } = this.state;
    const middle = this.getMiddle(square);
    const columnIndex = square % boardSize;
    // Spreads the colours evenly from the first column to the last.
    const colourNumber = Math.round((columnIndex * (LINE_COLOUR_COUNT - 1)) / (boardSize - 1));
    const group = createSvgElement("g", { class: "line-square", "data-line-colour": colourNumber });
    group.classList.toggle("is-mistake", isMistake);
    group.classList.toggle("is-end", lineIndex === line.length - 1);
    for (const neighbourSquare of [line[lineIndex - 1], line[lineIndex + 1]]) {
      if (neighbourSquare !== undefined) {
        group.append(createSvgElement("path", { d: this.describeHalfNeck(square, neighbourSquare) }));
      }
    }
    let radius = DROP_RADIUS;
    if (numberSquares.includes(square)) {
      radius = NUMBER_DROP_RADIUS;
    }
    group.append(createSvgElement("circle", { cx: middle.left, cy: middle.top, r: radius }));
    return group;
  }

  // The neck from a square's drop to the edge of the next square, thinnest at
  // the edge, where the other half meets it.
  describeHalfNeck(square, neighbourSquare) {
    const middle = this.getMiddle(square);
    const neighbourMiddle = this.getMiddle(neighbourSquare);
    const acrossStep = neighbourMiddle.left - middle.left;
    const downStep = neighbourMiddle.top - middle.top;

    // A point `forward` squares towards the neighbour and `sideways` squares to
    // the side of that direction.
    function describePoint(forward, sideways) {
      const left = middle.left + acrossStep * forward - downStep * sideways;
      const top = middle.top + downStep * forward + acrossStep * sideways;
      return `${left.toFixed(COORDINATE_DECIMALS)} ${top.toFixed(COORDINATE_DECIMALS)}`;
    }

    // Where the neck leaves the drop, and how far forward its curve bends.
    const leavingForward = DROP_RADIUS * NECK_LEAVING_COSINE;
    const leavingSideways = DROP_RADIUS * NECK_LEAVING_SINE;
    const bendForward = leavingForward + (leavingSideways - NECK_HALF_WIDTH) * NECK_BEND_RATIO;
    return [
      `M${describePoint(leavingForward, leavingSideways)}`,
      `Q${describePoint(bendForward, NECK_HALF_WIDTH)} ${describePoint(NECK_END, NECK_HALF_WIDTH)}`,
      `L${describePoint(NECK_END, -NECK_HALF_WIDTH)}`,
      `Q${describePoint(bendForward, -NECK_HALF_WIDTH)} ${describePoint(leavingForward, -leavingSideways)}`,
      "Z",
    ].join("");
  }

  // The dashed way on that a hint shows.
  describeHint() {
    return this.state.hintedSquares
      .map((square, hintIndex) => {
        const middle = this.getMiddle(square);
        let command = "L";
        if (hintIndex === 0) {
          command = "M";
        }
        return `${command}${middle.left} ${middle.top}`;
      })
      .join("");
  }

  // What a screen reader says about a square.
  describePlace(square) {
    const { boardSize } = this.puzzle;
    return `row ${Math.floor(square / boardSize) + 1}, column ${(square % boardSize) + 1}`;
  }

  // What a screen reader says about the line.
  describeLine() {
    const { numberSquares } = this.puzzle;
    const { line, squareCount, hintedSquares } = this.state;
    const nextNumberIndex = this.state.countReachedNumbers();
    const parts = [`Line at ${this.describePlace(this.state.getEndSquare())}.`, `${line.length} of ${squareCount} squares.`];
    if (nextNumberIndex < numberSquares.length) {
      parts.push(`Number ${nextNumberIndex + 1} is at ${this.describePlace(numberSquares[nextNumberIndex])}.`);
    }
    if (hintedSquares.length > 1) {
      parts.push(`The way on is ${this.describePlace(hintedSquares[1])}.`);
    }
    return parts.join(" ");
  }

  // Whether drags, taps and keys do anything.
  setCanPlay(canPlay) {
    this.canPlay = canPlay;
    this.board.classList.toggle("can-play", canPlay);
    if (!canPlay) {
      this.drag = null;
    }
  }

  // Lets go of a drag, such as when a hint has changed the line under it.
  endDrag() {
    this.drag = null;
  }

  // Listens for everything a player can do to the board.
  listen() {
    this.board.addEventListener("pointerdown", (event) => {
      this.startPress(event);
    });
    this.board.addEventListener("pointermove", (event) => {
      this.movePress(event);
    });
    for (const eventName of ["pointerup", "pointercancel"]) {
      this.board.addEventListener(eventName, (event) => {
        if (this.drag !== null && this.drag.pointerId === event.pointerId) {
          this.endDrag();
        }
      });
    }
    document.addEventListener("keydown", (event) => {
      this.pressKey(event);
    });
    new ResizeObserver(() => {
      this.fitToScreen();
    }).observe(this.holder);
    window.addEventListener("resize", () => {
      this.fitToScreen();
    });
  }

  // Where the pointer is, counted in squares from the top left corner.
  getPointerPosition(event) {
    const bounds = this.board.getBoundingClientRect();
    return {
      left: (event.clientX - bounds.left - BOARD_PADDING_PIXELS) / this.squarePixels,
      top: (event.clientY - bounds.top - BOARD_PADDING_PIXELS) / this.squarePixels,
    };
  }

  // The square at a position, or null outside the board or further than
  // `reach` from the middle of the square.
  getSquareAt(position, reach) {
    const { boardSize } = this.puzzle;
    const columnIndex = Math.floor(position.left);
    const rowIndex = Math.floor(position.top);
    if (columnIndex < 0 || rowIndex < 0 || columnIndex >= boardSize || rowIndex >= boardSize) {
      return null;
    }
    const distanceAcross = Math.abs(position.left - columnIndex - HALF_SQUARE);
    const distanceDown = Math.abs(position.top - rowIndex - HALF_SQUARE);
    if (Math.max(distanceAcross, distanceDown) > reach) {
      return null;
    }
    return rowIndex * boardSize + columnIndex;
  }

  // A finger or mouse button goes down. On the line, the line is cut back to
  // there. On an empty square straight ahead of its end, the line goes to it.
  startPress(event) {
    // Every touch is felt, even one that the line cannot follow.
    const isTouch = event.pointerType !== "mouse";
    if (isTouch) {
      vibrateForTouch();
    }
    // A button above 0 is any mouse button but the main one.
    if (!this.canPlay || this.drag !== null || event.button > 0) {
      return;
    }
    const position = this.getPointerPosition(event);
    const square = this.getSquareAt(position, HALF_SQUARE);
    if (square === null) {
      return;
    }
    let way = [square];
    if (!this.state.line.includes(square)) {
      way = this.state.findStraightWay(square);
    }
    if (way.length === 0) {
      return;
    }
    this.board.setPointerCapture(event.pointerId);
    this.drag = { pointerId: event.pointerId, position, square, hasMoved: false, isTouch };
    for (const nextSquare of way) {
      this.sendMove(nextSquare);
    }
  }

  // The pointer moves. A quick finger skips squares, so every square between
  // here and the last position is visited.
  movePress(event) {
    if (this.drag === null || this.drag.pointerId !== event.pointerId) {
      return;
    }
    const startPosition = this.drag.position;
    const endPosition = this.getPointerPosition(event);
    const distanceAcross = endPosition.left - startPosition.left;
    const distanceDown = endPosition.top - startPosition.top;
    const distanceMoved = Math.hypot(distanceAcross, distanceDown);
    const stepCount = Math.max(1, Math.ceil(distanceMoved * DRAG_CHECKS_PER_SQUARE));
    for (let step = 1; step <= stepCount; step += 1) {
      // The last move may have solved the board, which ends the drag.
      if (this.drag === null) {
        return;
      }
      const position = {
        left: startPosition.left + (distanceAcross * step) / stepCount,
        top: startPosition.top + (distanceDown * step) / stepCount,
      };
      const square = this.getSquareAt(position, DRAG_REACH);
      if (square !== null && square !== this.drag.square) {
        this.drag.square = square;
        this.dragTo(square, position);
      }
    }
    if (this.drag !== null) {
      this.drag.position = endPosition;
    }
  }

  // The drag has reached another square.
  dragTo(square, position) {
    const { boardSize } = this.puzzle;
    const { line } = this.state;
    const lineIndex = line.indexOf(square);
    if (lineIndex !== -1) {
      if (lineIndex >= line.length - DRAG_BACK_SQUARES) {
        this.sendMove(square);
      }
      return;
    }
    if (this.state.canExtendTo(square)) {
      this.sendMove(square);
      return;
    }
    const endSquare = this.state.getEndSquare();
    const columnStep = (square % boardSize) - (endSquare % boardSize);
    const rowStep = Math.floor(square / boardSize) - Math.floor(endSquare / boardSize);
    if (Math.abs(columnStep) === 1 && Math.abs(rowStep) === 1) {
      this.cutCorner(square, [endSquare + columnStep, endSquare + rowStep * boardSize], position);
    } else if (Math.abs(columnStep) + Math.abs(rowStep) === 1) {
      this.showBlocked(endSquare);
    }
  }

  // The finger went diagonally, past a corner. The line goes round by whichever
  // of the two squares beside it the finger passed closer to, if it can.
  cutCorner(square, squaresBetween, position) {
    // How far the finger is from the middle of a square.
    const getDistance = (otherSquare) => {
      const middle = this.getMiddle(otherSquare);
      return Math.hypot(middle.left - position.left, middle.top - position.top);
    };
    squaresBetween.sort((firstSquare, secondSquare) => {
      return getDistance(firstSquare) - getDistance(secondSquare);
    });
    for (const squareBetween of squaresBetween) {
      if (this.state.canGoThrough(squareBetween, square)) {
        this.sendMove(squareBetween);
        this.sendMove(square);
        return;
      }
    }
  }

  // Sends one step of the line. The first one of a drag that changes anything
  // starts a stroke, and the rest carry it on, so one undo takes it all back.
  sendMove(square) {
    if (this.drag === null || !this.state.canMoveTo(square)) {
      return;
    }
    let kind = "move";
    if (!this.drag.hasMoved) {
      kind = "start";
    }
    // Kept here, because solving the board ends the drag and opens the replay.
    const { state, drag } = this;
    drag.hasMoved = true;
    this.onAction({ kind, square });
    if (drag.isTouch) {
      this.vibrateForMove(state, square);
    }
  }

  // Lets the finger feel each square the line goes to, and numbers a bit more.
  vibrateForMove(state, square) {
    if (state.isSolved) {
      vibrateForSolved();
    } else if (state.puzzle.numberSquares.includes(square)) {
      vibrateForNumber();
    } else {
      vibrateForTouch();
    }
  }

  // Lights up a square for a moment, because the line cannot leave it that way.
  showBlocked(square) {
    const { boardSize } = this.puzzle;
    this.blockedMark.setAttribute("x", square % boardSize);
    this.blockedMark.setAttribute("y", Math.floor(square / boardSize));
    this.blockedMark.classList.add("is-shown");
    clearTimeout(this.blockedTimer);
    this.blockedTimer = setTimeout(() => {
      this.blockedMark.classList.remove("is-shown");
    }, BLOCKED_MILLISECONDS);
  }

  // Arrow keys move the end of the line, Backspace undoes and H asks for a hint.
  pressKey(event) {
    if (!this.canPlay || this.drag !== null || isModalOpen()) {
      return;
    }
    // Shortcuts such as Ctrl and H belong to the browser.
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    // Keys meant for a field are left alone.
    if (event.target.closest("input, textarea") !== null) {
      return;
    }
    if (ARROW_STEPS[event.key] !== undefined) {
      event.preventDefault();
      this.moveWithArrow(ARROW_STEPS[event.key], event.repeat);
    } else if (event.key === "Backspace") {
      event.preventDefault();
      this.onAction({ kind: "undo" });
    } else if (event.key.toLowerCase() === "h" && !event.repeat) {
      this.onAction({ kind: "hint" });
    }
  }

  // Moves the end of the line one square. Back over itself is only ever one
  // step, because the arrows cannot jump along the line. A key held down goes on
  // with the same stroke.
  moveWithArrow({ rows, columns }, isHeldDown) {
    const { boardSize } = this.puzzle;
    const { line } = this.state;
    const endSquare = this.state.getEndSquare();
    const columnIndex = (endSquare % boardSize) + columns;
    const rowIndex = Math.floor(endSquare / boardSize) + rows;
    if (columnIndex < 0 || rowIndex < 0 || columnIndex >= boardSize || rowIndex >= boardSize) {
      return;
    }
    const square = rowIndex * boardSize + columnIndex;
    // Whether it is the square just before the end of the line.
    const isStepBack = line[line.length - 2] === square;
    if (isStepBack || this.state.canExtendTo(square)) {
      let kind = "start";
      if (isHeldDown) {
        kind = "move";
      }
      this.onAction({ kind, square });
    } else {
      this.showBlocked(endSquare);
    }
  }
}
