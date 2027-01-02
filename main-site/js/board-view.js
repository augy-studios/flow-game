// Draws the board and turns drags, taps and keys into actions. It draws what
// the GameState says and asks it where the line may go, but it never changes
// it: the game does that when it gets the action.
//
// Everything is drawn as SVG, where one square is one unit wide, so it stays
// sharp at any size. Colours come from theme.css.

import { HALF_SQUARE, createSvgElement, getSquareMiddle } from "./board-drawing.js";
import { FlowLine } from "./flow-line.js";
import { vibrateForNumber, vibrateForSolved, vibrateForTouch } from "./haptics.js";
import { isModalOpen } from "./ui.js";

const SMALLEST_SQUARE_PIXELS = 34;
const LARGEST_SQUARE_PIXELS = 92;
// Room for the top bar when the page is scrolled down to the board.
const SPACE_FOR_TOP_BAR_PIXELS = 90;
// Room kept under the board for the buttons.
const SPACE_UNDER_BOARD_PIXELS = 84;
// The space between the last square and the edge of the board.
const BOARD_PADDING_PIXELS = 6;

// Sizes inside the drawing, in squares.
const NUMBER_RING_RADIUS = 0.28;
const EMPTY_DOT_RADIUS = 0.15;
// From the middle of a square down to the bottom of its number: half the height
// of a digit in Jua (0.715) at the font size in style.css (0.36). Some iPhones
// ignore dominant-baseline at this size, so the number is placed by hand.
const NUMBER_DROP = (0.36 * 0.715) / 2;

// While dragging, a square counts once the finger is this close to its middle,
// so that brushing a corner does nothing.
const DRAG_REACH = 0.42;
// The furthest the liquid follows a finger out of the last square before the
// next one counts.
const LONGEST_LEAN = 0.6;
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

// The board on the page. It knows nothing about scores or who is playing.
export class BoardView {
  // `onAction` is called with { kind, square } for each square the line should
  // go to, and with { kind } for the undo and hint keys.
  constructor(holder, onAction) {
    this.holder = holder;
    this.onAction = onAction;
    this.puzzle = null;
    this.state = null;
    this.mistakeSquares = [];
    this.flowLine = null;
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

  // Puts a board on the page. A board that is there already stays, so that the
  // line flows on from where it is when a replay opens.
  setPuzzle(puzzle) {
    const isSamePuzzle = puzzle === this.puzzle;
    this.puzzle = puzzle;
    this.state = null;
    this.drag = null;
    clearTimeout(this.blockedTimer);
    this.status.textContent = "";
    if (isSamePuzzle) {
      this.fitToScreen();
      return;
    }
    const { boardSize, numberSquares } = puzzle;
    this.board.setAttribute(
      "aria-label",
      `Flow board, ${boardSize} by ${boardSize}, with numbers 1 to ${numberSquares.length}. Arrow keys move the line, Backspace undoes.`,
    );

    const drawing = createSvgElement("svg", { viewBox: `0 0 ${boardSize} ${boardSize}`, "aria-hidden": "true" });
    this.blockedMark = createSvgElement("rect", { class: "blocked-mark", width: 1, height: 1 });
    const lineLayer = createSvgElement("g", { class: "line-layer" });
    if (this.flowLine !== null) {
      this.flowLine.stop();
    }
    this.flowLine = new FlowLine(puzzle, lineLayer);
    this.hintPath = createSvgElement("path", { class: "hint-path" });
    this.numbers = this.createNumbers();
    const rings = this.numbers.map((number) => {
      return number.ring;
    });
    const numberTexts = this.numbers.map((number) => {
      return number.text;
    });
    // In order from the bottom to the top. The liquid flows over the rings and
    // under the numbers.
    drawing.append(
      this.blockedMark,
      createSvgElement("path", { class: "grid-lines", d: this.describeGrid() }),
      ...this.createDots(),
      ...rings,
      lineLayer,
      this.hintPath,
      createSvgElement("path", { class: "walls", d: this.describeWalls() }),
      ...numberTexts,
    );
    this.board.replaceChildren(drawing);
    this.fitToScreen();
  }

  // The middle of a square, in squares from the top left corner.
  getMiddle(square) {
    return getSquareMiddle(this.puzzle.boardSize, square);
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

  // A small ring for every square without a number.
  createDots() {
    const { answerPath, numberSquares } = this.puzzle;
    const emptySquares = answerPath.filter((square) => {
      return !numberSquares.includes(square);
    });
    return emptySquares.map((square) => {
      const middle = this.getMiddle(square);
      return createSvgElement("circle", { class: "empty-dot", cx: middle.left, cy: middle.top, r: EMPTY_DOT_RADIUS });
    });
  }

  // The numbers in order, each with its ring.
  createNumbers() {
    return this.puzzle.numberSquares.map((square, numberIndex) => {
      const middle = this.getMiddle(square);
      const ring = createSvgElement("circle", {
        class: "number-ring",
        cx: middle.left,
        cy: middle.top,
        r: NUMBER_RING_RADIUS,
      });
      const text = createSvgElement("text", {
        class: "number-text",
        x: middle.left,
        y: middle.top + NUMBER_DROP,
      });
      text.textContent = numberIndex + 1;
      return { ring, text };
    });
  }

  // Makes the squares as large as the width and height allow, in whole pixels
  // so that every line is sharp.
  fitToScreen() {
    if (this.puzzle === null || this.holder.clientWidth === 0) {
      return;
    }
    const { boardSize } = this.puzzle;
    // The board and what belongs to it can be scrolled up to the top bar, so a
    // result above them takes no room from the board.
    const topOfArea = this.holder.parentElement.getBoundingClientRect().top;
    const spaceInArea = this.holder.getBoundingClientRect().top - topOfArea;
    const topOfBoard = Math.min(topOfArea + window.scrollY, SPACE_FOR_TOP_BAR_PIXELS) + spaceInArea;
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
    this.mistakeSquares = mistakeSquares;
    this.blockedMark.classList.remove("is-shown");
    this.board.classList.toggle("is-solved", state.isSolved);
    const nextNumberIndex = state.countReachedNumbers();
    this.numbers.forEach(({ ring, text }, numberIndex) => {
      text.classList.toggle("is-reached", numberIndex < nextNumberIndex);
      ring.classList.toggle("is-next", numberIndex === nextNumberIndex);
      text.classList.toggle("is-next", numberIndex === nextNumberIndex);
    });
    this.updateFlow();
    this.hintPath.setAttribute("d", this.describeHint());
    if (this.canPlay && this.drag === null) {
      this.status.textContent = this.describeLine();
    }
  }

  // Tells the liquid where to flow: to the end of the line, and while a finger
  // drags it, on or back to where the finger is between two squares.
  updateFlow() {
    if (this.state === null) {
      return;
    }
    const { line, isSolved } = this.state;
    const path = line.slice();
    let head = line.length - 1;
    const lean = this.findLean();
    if (lean !== null && lean.square === line[line.length - 2]) {
      head -= lean.distance;
    } else if (lean !== null) {
      path.push(lean.square);
      head += lean.distance;
    }
    this.flowLine.flowTo({
      path,
      head,
      isDragged: this.drag !== null,
      mistakeSquares: this.mistakeSquares,
      isSolved,
    });
  }

  // How far the finger is from the middle of the last square, and the square it
  // is heading for. Null if the line cannot go that way, or nothing is dragged.
  findLean() {
    if (this.drag === null || this.state.isSolved) {
      return null;
    }
    const { line } = this.state;
    const middle = this.getMiddle(this.state.getEndSquare());
    const distanceAcross = this.drag.position.left - middle.left;
    const distanceDown = this.drag.position.top - middle.top;
    let step = { rows: 0, columns: Math.sign(distanceAcross) };
    if (Math.abs(distanceDown) > Math.abs(distanceAcross)) {
      step = { rows: Math.sign(distanceDown), columns: 0 };
    }
    const sidewaysDistance = Math.min(Math.abs(distanceAcross), Math.abs(distanceDown));
    const square = this.getSquareBeside(step);
    if (square === null || sidewaysDistance > HALF_SQUARE) {
      return null;
    }
    if (square !== line[line.length - 2] && !this.state.canExtendTo(square)) {
      return null;
    }
    const distance = Math.max(Math.abs(distanceAcross), Math.abs(distanceDown));
    return { square, distance: Math.min(LONGEST_LEAN, distance) };
  }

  // The square one step from the end of the line, or null if that is off the
  // board.
  getSquareBeside({ rows, columns }) {
    const { boardSize } = this.puzzle;
    const endSquare = this.state.getEndSquare();
    const columnIndex = (endSquare % boardSize) + columns;
    const rowIndex = Math.floor(endSquare / boardSize) + rows;
    if (columnIndex < 0 || rowIndex < 0 || columnIndex >= boardSize || rowIndex >= boardSize) {
      return null;
    }
    return rowIndex * boardSize + columnIndex;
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
      this.endDrag();
    }
  }

  // Lets go of a drag, such as when a hint has changed the line under it.
  endDrag() {
    this.drag = null;
    this.updateFlow();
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

  // The nearest place to a position that is not past the middle of an outer
  // square, so a finger that slides off the board still moves along its edge.
  keepOnBoard(position) {
    const furthest = this.puzzle.boardSize - HALF_SQUARE;
    return {
      left: Math.min(furthest, Math.max(HALF_SQUARE, position.left)),
      top: Math.min(furthest, Math.max(HALF_SQUARE, position.top)),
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
    this.drag = {
      pointerId: event.pointerId,
      // Where the finger really is, which may be off the board.
      pointerPosition: position,
      // The same place, kept on the board.
      position: this.keepOnBoard(position),
      square,
      hasMoved: false,
      isTouch,
    };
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
    const startPosition = this.drag.pointerPosition;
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
      const pointerPosition = {
        left: startPosition.left + (distanceAcross * step) / stepCount,
        top: startPosition.top + (distanceDown * step) / stepCount,
      };
      const position = this.keepOnBoard(pointerPosition);
      this.drag.pointerPosition = pointerPosition;
      this.drag.position = position;
      const square = this.getSquareAt(position, DRAG_REACH);
      if (square !== null && square !== this.drag.square) {
        this.drag.square = square;
        this.dragTo(square, position);
      }
    }
    this.updateFlow();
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
  moveWithArrow(step, isHeldDown) {
    const { line } = this.state;
    const square = this.getSquareBeside(step);
    if (square === null) {
      return;
    }
    // Whether it is the square just before the end of the line.
    const isStepBack = line[line.length - 2] === square;
    if (isStepBack || this.state.canExtendTo(square)) {
      let kind = "start";
      if (isHeldDown) {
        kind = "move";
      }
      this.onAction({ kind, square });
    } else {
      this.showBlocked(this.state.getEndSquare());
    }
  }
}
