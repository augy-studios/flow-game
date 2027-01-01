// Draws the line as liquid that flows from square to square. Each filled square
// holds a drop, joined to the next by a neck. At the front a drop is pulled out
// of the last filled square, and the neck behind it thins as it goes.

import { HALF_SQUARE, createSvgElement, getSquareMiddle } from "./board-drawing.js";
import { FlowMotion } from "./flow-motion.js";

// Sizes are in squares.
const DROP_RADIUS = 0.4;
const NUMBER_DROP_RADIUS = 0.43;
// Half the width of a neck at its thinnest, between two filled squares.
const NECK_HALF_WIDTH = 0.19;
// A neck between two filled squares leaves its drop about 50 degrees round from
// the front. This is the cosine of that angle.
const NECK_LEAVING_COSINE = 0.645;
// The two halves of a neck overlap by this much, so no gap shows.
const OVERLAP = 0.005;
// Decimal places kept in coordinates.
const COORDINATE_DECIMALS = 3;
// How many line colours theme.css has, from the left of the board to the right.
const LINE_COLOUR_COUNT = 8;

// How closely the liquid keeps up with a finger, and how quickly it flows out
// and runs back when it is not being dragged.
const DRAG_QUICKNESS = 45;
const FLOW_QUICKNESS = 20;
// Slower, so that the eye can follow a long line as it drains.
const DRAIN_QUICKNESS = 14;
// A drop swells for a moment as the liquid fills it.
const SWELL_SIZE = 0.045;
const SWELL_MILLISECONDS = 300;
// The shimmer that runs along a solved line, from 1 to the last number. It is
// bands of faint white light, each shorter than the one under it, which add up
// to a soft light that is brightest in the middle. Lengths are in squares.
const SHIMMER_BAND_COUNT = 9;
const SHIMMER_BAND_OPACITY = 0.15;
const LONGEST_SHIMMER_BAND = 4.5;
const SHIMMER_WIDTH = 0.9;
// A longer line takes a bit longer.
const SHORTEST_SHIMMER_MILLISECONDS = 600;
const SHIMMER_MILLISECONDS_PER_SQUARE = 7;
// The time taken to be passed before the first picture of a movement.
const FIRST_FRAME_MILLISECONDS = 16;
const MILLISECONDS_PER_SECOND = 1000;

const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");

// A value part of the way from one number to another.
function blend(startValue, endValue, portion) {
  return startValue + (endValue - startValue) * portion;
}

// Writes half of a neck as an SVG path: from the drop at `middle` to the point
// halfway to another drop, `distance` squares away. The direction is a step of
// one square across or down. Close drops share a neck as wide as themselves,
// and it thins as they part.
function describeHalfNeck(middle, acrossStep, downStep, distance) {
  // A point `forward` squares towards the other drop and `sideways` squares to
  // the side of that direction.
  function describePoint(forward, sideways) {
    const left = middle.left + acrossStep * forward - downStep * sideways;
    const top = middle.top + downStep * forward + acrossStep * sideways;
    return `${left.toFixed(COORDINATE_DECIMALS)} ${top.toFixed(COORDINATE_DECIMALS)}`;
  }

  const halfWidth = blend(DROP_RADIUS, NECK_HALF_WIDTH, distance * distance);
  const halfway = distance / 2;
  // Where the neck leaves the drop.
  const cosine = NECK_LEAVING_COSINE * distance;
  const sine = Math.sqrt(1 - cosine * cosine);
  const leavingForward = DROP_RADIUS * cosine;
  const leavingSideways = DROP_RADIUS * sine;
  // The neck carries on straight from the drop's edge until it is as thin as it
  // gets, and bends there.
  const straightPart = (leavingSideways - halfWidth) * (sine / cosine);
  const bendForward = Math.min(halfway, leavingForward + straightPart);
  const neckEnd = halfway + OVERLAP;
  return [
    `M${describePoint(leavingForward, leavingSideways)}`,
    `Q${describePoint(bendForward, halfWidth)} ${describePoint(neckEnd, halfWidth)}`,
    `L${describePoint(neckEnd, -halfWidth)}`,
    `Q${describePoint(bendForward, -halfWidth)} ${describePoint(leavingForward, -leavingSideways)}`,
    "Z",
  ].join("");
}

// The liquid line on one board.
export class FlowLine {
  // `layer` is the SVG group to draw in.
  constructor(puzzle, layer) {
    this.puzzle = puzzle;
    this.layer = layer;
    this.motion = new FlowMotion(puzzle.numberSquares[0]);
    this.isDragged = false;
    this.mistakeSquares = new Set();
    this.isSolved = false;
    this.hasShimmered = false;
    this.shimmerStart = null;
    this.frameRequest = null;
    this.lastFrameTime = null;
    // What is drawn for each filled square, in the order of the line.
    this.filledSquares = [];
    this.filledLayer = createSvgElement("g", { id: "flow-filled-squares" });
    // The moving drop is drawn twice, each time cut off at the edge of a square,
    // because each square has its own colour.
    this.leavingPart = this.createMovingPart("flow-leaving-square");
    this.arrivingPart = this.createMovingPart("flow-arriving-square");
    this.shimmer = this.createShimmer();
    layer.append(this.filledLayer, this.leavingPart.group, this.arrivingPart.group, this.shimmer.group);
    this.draw(performance.now());
  }

  // Makes one copy of the moving drop and its neck, seen only inside a square.
  createMovingPart(clipId) {
    const clipSquare = createSvgElement("rect", {});
    const clip = createSvgElement("clipPath", { id: clipId });
    clip.append(clipSquare);
    const group = createSvgElement("g", { class: "line-head" });
    const shapes = createSvgElement("g", { "clip-path": `url(#${clipId})` });
    const neckBehind = createSvgElement("path", {});
    const neckAhead = createSvgElement("path", {});
    const drop = createSvgElement("circle", {});
    shapes.append(neckBehind, neckAhead, drop);
    group.append(clip, shapes);
    return { group, clipSquare, neckBehind, neckAhead, drop };
  }

  // Makes the bands of light, hidden until the board is solved.
  createShimmer() {
    const lineShape = createSvgElement("mask", {
      id: "flow-line-shape",
      class: "line-shape",
      maskUnits: "userSpaceOnUse",
      x: 0,
      y: 0,
      width: this.puzzle.boardSize,
      height: this.puzzle.boardSize,
    });
    lineShape.append(createSvgElement("use", { href: "#flow-filled-squares" }));
    const light = createSvgElement("g", { class: "shimmer", mask: "url(#flow-line-shape)" });
    const bands = [];
    for (let bandNumber = SHIMMER_BAND_COUNT; bandNumber >= 1; bandNumber -= 1) {
      const length = (LONGEST_SHIMMER_BAND * bandNumber) / SHIMMER_BAND_COUNT;
      const band = createSvgElement("path", { "stroke-width": SHIMMER_WIDTH, "stroke-opacity": SHIMMER_BAND_OPACITY });
      light.append(band);
      bands.push({ band, length });
    }
    const group = createSvgElement("g", { hidden: "" });
    group.append(lineShape, light);
    return { group, bands };
  }

  // Sets where the liquid should flow to. `head` counts along `path`, and may be
  // between two squares while a finger is.
  flowTo({ path, head, isDragged, mistakeSquares, isSolved }) {
    // Squares the liquid is still leaving keep their colour until it has gone.
    const leavingMistakes = [...this.mistakeSquares].filter((square) => {
      return !path.includes(square);
    });
    this.mistakeSquares = new Set([...mistakeSquares, ...leavingMistakes]);
    for (const { square, group } of this.filledSquares) {
      group.classList.toggle("is-mistake", this.mistakeSquares.has(square));
    }

    this.isSolved = isSolved;
    if (!isSolved) {
      this.hasShimmered = false;
      this.stopShimmer();
    }
    this.isDragged = isDragged;
    this.motion.setTarget(path, head);
    if (reducedMotion.matches) {
      this.motion.finish();
      this.draw(performance.now());
      return;
    }
    this.requestFrame();
  }

  // Stops for good, when another board takes this one's place.
  stop() {
    cancelAnimationFrame(this.frameRequest);
    this.frameRequest = null;
  }

  // Asks the browser for the next picture, unless one is on its way.
  requestFrame() {
    if (this.frameRequest === null) {
      this.frameRequest = requestAnimationFrame((time) => {
        this.showFrame(time);
      });
    }
  }

  // Moves the liquid on and draws it, for as long as anything moves.
  showFrame(time) {
    this.frameRequest = null;
    let millisecondsPassed = FIRST_FRAME_MILLISECONDS;
    if (this.lastFrameTime !== null) {
      millisecondsPassed = Math.max(0, time - this.lastFrameTime);
    }
    this.lastFrameTime = time;
    this.motion.advance(millisecondsPassed / MILLISECONDS_PER_SECOND, this.getQuickness());
    const isSwelling = this.draw(time);
    if (this.motion.hasArrived() && this.isSolved && !this.hasShimmered) {
      this.startShimmer(time);
    }
    this.drawShimmer(time);
    if (isSwelling || !this.motion.hasArrived() || this.shimmerStart !== null) {
      this.requestFrame();
    } else {
      this.lastFrameTime = null;
    }
  }

  // How quickly the liquid should move now.
  getQuickness() {
    if (this.isDragged) {
      return DRAG_QUICKNESS;
    }
    if (this.motion.isRunningBack) {
      return DRAIN_QUICKNESS;
    }
    return FLOW_QUICKNESS;
  }

  // Starts the light at 1. Each drop swells as the light passes it.
  startShimmer(time) {
    this.hasShimmered = true;
    this.shimmerStart = time;
    const { path } = this.motion;
    const linePath = path
      .map((square) => {
        const middle = getSquareMiddle(this.puzzle.boardSize, square);
        return `${middle.left} ${middle.top}`;
      })
      .join("L");
    for (const { band, length } of this.shimmer.bands) {
      band.setAttribute("d", `M${linePath}`);
      // One dash, then a gap too long for a second one to show.
      band.setAttribute("stroke-dasharray", `${length} ${path.length + 2 * LONGEST_SHIMMER_BAND}`);
    }
    this.shimmer.group.removeAttribute("hidden");
    const millisecondsPerSquare = this.getShimmerMilliseconds() / this.getShimmerDistance();
    this.filledSquares.forEach((filledSquare, lineIndex) => {
      filledSquare.swellStart = time + lineIndex * millisecondsPerSquare;
    });
  }

  // How far the light travels, in squares: along the line and out at the end.
  getShimmerDistance() {
    return this.motion.path.length - 1 + LONGEST_SHIMMER_BAND;
  }

  // How long the light takes.
  getShimmerMilliseconds() {
    return SHORTEST_SHIMMER_MILLISECONDS + this.motion.path.length * SHIMMER_MILLISECONDS_PER_SQUARE;
  }

  // Puts the light where it should be now, and takes it away at the end.
  drawShimmer(time) {
    if (this.shimmerStart === null) {
      return;
    }
    const portion = (time - this.shimmerStart) / this.getShimmerMilliseconds();
    if (portion >= 1) {
      this.stopShimmer();
      return;
    }
    const lightMiddle = portion * this.getShimmerDistance() - LONGEST_SHIMMER_BAND / 2;
    for (const { band, length } of this.shimmer.bands) {
      // A negative offset moves the dash forwards along the line.
      band.setAttribute("stroke-dashoffset", length / 2 - lightMiddle);
    }
  }

  // Takes the light away.
  stopShimmer() {
    this.shimmerStart = null;
    this.shimmer.group.setAttribute("hidden", "");
  }

  // Draws the liquid as it is now. Returns whether a drop is still swelling.
  draw(time) {
    const { path, head } = this.motion;
    const lastFilledIndex = Math.floor(head);
    while (this.filledSquares.length > lastFilledIndex + 1) {
      this.emptyLastSquare();
    }
    while (this.filledSquares.length < lastFilledIndex + 1) {
      this.fillSquare(path, this.filledSquares.length, time);
    }
    this.drawMovingDrop(path[lastFilledIndex], path[lastFilledIndex + 1], head - lastFilledIndex);
    return this.drawSwells(time);
  }

  // Adds the next square of the path, with a neck to the one before it.
  fillSquare(path, lineIndex, time) {
    const square = path[lineIndex];
    const middle = getSquareMiddle(this.puzzle.boardSize, square);
    const radius = this.getDropRadius(square);
    const group = createSvgElement("g", { class: "line-square", "data-line-colour": this.getColourNumber(square) });
    group.classList.toggle("is-mistake", this.mistakeSquares.has(square));
    const drop = createSvgElement("circle", { cx: middle.left, cy: middle.top, r: radius });
    const filledSquare = { square, group, drop, radius, neckAhead: null, swellStart: null };

    if (lineIndex > 0) {
      const before = this.filledSquares[lineIndex - 1];
      const middleBefore = getSquareMiddle(this.puzzle.boardSize, before.square);
      const acrossStep = middle.left - middleBefore.left;
      const downStep = middle.top - middleBefore.top;
      before.neckAhead = createSvgElement("path", { d: describeHalfNeck(middleBefore, acrossStep, downStep, 1) });
      before.group.prepend(before.neckAhead);
      group.append(createSvgElement("path", { d: describeHalfNeck(middle, -acrossStep, -downStep, 1) }));
      if (!reducedMotion.matches) {
        filledSquare.swellStart = time;
      }
    }
    group.append(drop);
    this.filledLayer.append(group);
    this.filledSquares.push(filledSquare);
  }

  // Takes off the last filled square, and the neck that led to it.
  emptyLastSquare() {
    const { square, group } = this.filledSquares.pop();
    group.remove();
    const last = this.filledSquares[this.filledSquares.length - 1];
    last.neckAhead.remove();
    last.neckAhead = null;
    if (!this.motion.targetPath.includes(square)) {
      this.mistakeSquares.delete(square);
    }
  }

  // Draws the drop on its way from one square to the next. `portion` is how far
  // it has come, from 0 to 1.
  drawMovingDrop(leavingSquare, arrivingSquare, portion) {
    const isMoving = portion > 0 && arrivingSquare !== undefined;
    for (const { group } of [this.leavingPart, this.arrivingPart]) {
      group.toggleAttribute("hidden", !isMoving);
    }
    if (!isMoving) {
      return;
    }
    const { boardSize } = this.puzzle;
    const start = getSquareMiddle(boardSize, leavingSquare);
    const end = getSquareMiddle(boardSize, arrivingSquare);
    const acrossStep = end.left - start.left;
    const downStep = end.top - start.top;
    const middle = { left: blend(start.left, end.left, portion), top: blend(start.top, end.top, portion) };
    const radius = blend(this.getDropRadius(leavingSquare), this.getDropRadius(arrivingSquare), portion);
    const neckBehind = describeHalfNeck(start, acrossStep, downStep, portion);
    const neckAhead = describeHalfNeck(middle, -acrossStep, -downStep, portion);

    this.cutToSquare(this.leavingPart, leavingSquare, OVERLAP);
    this.cutToSquare(this.arrivingPart, arrivingSquare, 0);
    for (const part of [this.leavingPart, this.arrivingPart]) {
      part.neckBehind.setAttribute("d", neckBehind);
      part.neckAhead.setAttribute("d", neckAhead);
      part.drop.setAttribute("cx", middle.left);
      part.drop.setAttribute("cy", middle.top);
      part.drop.setAttribute("r", radius);
    }
  }

  // Shows a copy of the moving drop only inside one square, in its colour.
  cutToSquare({ group, clipSquare }, square, margin) {
    const middle = getSquareMiddle(this.puzzle.boardSize, square);
    const size = 1 + 2 * margin;
    clipSquare.setAttribute("x", middle.left - HALF_SQUARE - margin);
    clipSquare.setAttribute("y", middle.top - HALF_SQUARE - margin);
    clipSquare.setAttribute("width", size);
    clipSquare.setAttribute("height", size);
    group.dataset.lineColour = this.getColourNumber(square);
    group.classList.toggle("is-mistake", this.mistakeSquares.has(square));
  }

  // Sets the size of each swelling drop. Returns whether any is still swelling.
  drawSwells(time) {
    let isSwelling = false;
    for (const filledSquare of this.filledSquares) {
      const { drop, radius, swellStart } = filledSquare;
      if (swellStart !== null && time >= swellStart) {
        const portion = (time - swellStart) / SWELL_MILLISECONDS;
        let swell = 0;
        if (portion < 1) {
          // Half a sine wave: it grows, then shrinks back.
          swell = SWELL_SIZE * Math.sin(Math.PI * portion);
          isSwelling = true;
        } else {
          filledSquare.swellStart = null;
        }
        drop.setAttribute("r", radius + swell);
      }
    }
    return isSwelling;
  }

  // How big the drop in a square is. Numbers have slightly bigger ones.
  getDropRadius(square) {
    if (this.puzzle.numberSquares.includes(square)) {
      return NUMBER_DROP_RADIUS;
    }
    return DROP_RADIUS;
  }

  // Spreads the colours evenly from the first column to the last.
  getColourNumber(square) {
    const { boardSize } = this.puzzle;
    const columnIndex = square % boardSize;
    return Math.round((columnIndex * (LINE_COLOUR_COUNT - 1)) / (boardSize - 1));
  }
}
