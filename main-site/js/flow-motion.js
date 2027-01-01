// Works out how the line flows from where it is drawn to where it should be.
// It only does the sums. flow-line.js does the drawing.
//
// `path` is a list of squares and `head` is how far along it the liquid has
// come: 0 is the middle of the first square, 2.5 is halfway between the third
// and the fourth. When the line has to change course, the liquid first runs
// back to where the old and new paths part, then out along the new one.

// Closer to its goal than this, in squares, the liquid has arrived.
const ARRIVED_DISTANCE = 0.002;

// Counts how many squares two paths have in common from the start.
function countSharedSquares(firstPath, secondPath) {
  let sharedCount = 0;
  while (sharedCount < firstPath.length && sharedCount < secondPath.length
    && firstPath[sharedCount] === secondPath[sharedCount]) {
    sharedCount += 1;
  }
  return sharedCount;
}

// The moving end of the line.
export class FlowMotion {
  // Starts with only the first square filled.
  constructor(firstSquare) {
    this.path = [firstSquare];
    this.head = 0;
    this.targetPath = this.path;
    this.targetHead = 0;
    // In squares a second, always towards the target.
    this.speed = 0;
    this.isRunningBack = false;
  }

  // Where the liquid stops running back and starts to flow out.
  findTurningPoint() {
    const lastSharedIndex = countSharedSquares(this.path, this.targetPath) - 1;
    return Math.min(this.head, lastSharedIndex, this.targetHead);
  }

  // Sets where to flow to. Both paths must start with the same square.
  setTarget(targetPath, targetHead) {
    this.targetPath = targetPath;
    this.targetHead = targetHead;
    const mustRunBack = this.head > this.findTurningPoint();
    // Liquid going the other way has to stop first.
    if (mustRunBack !== this.isRunningBack) {
      this.speed = 0;
      this.isRunningBack = mustRunBack;
    }
  }

  // Goes straight to the target.
  finish() {
    this.path = this.targetPath;
    this.head = this.targetHead;
    this.speed = 0;
    this.isRunningBack = false;
  }

  // Whether there is nowhere left to go.
  hasArrived() {
    return this.path === this.targetPath && this.head === this.targetHead;
  }

  // Moves on by a moment. It moves like a soft spring that never bounces, so it
  // speeds up and slows down gently. A higher `quickness` follows more closely.
  advance(seconds, quickness) {
    const turningPoint = this.findTurningPoint();
    const distanceBack = this.head - turningPoint;
    const distanceLeft = distanceBack + (this.targetHead - turningPoint);
    if (distanceLeft < ARRIVED_DISTANCE) {
      this.finish();
      return;
    }

    // The exact answer for such a spring, so it looks the same on a slow screen
    // and a fast one.
    const fading = Math.exp(-quickness * seconds);
    const pull = quickness * distanceLeft - this.speed;
    const newDistanceLeft = Math.max(0, (distanceLeft + pull * seconds) * fading);
    this.speed = Math.max(0, (this.speed + quickness * pull * seconds) * fading);
    const distanceMoved = distanceLeft - newDistanceLeft;

    if (distanceMoved < distanceBack) {
      this.isRunningBack = true;
      this.head -= distanceMoved;
      return;
    }
    // Past the turning point only the new path matters.
    this.isRunningBack = false;
    this.path = this.targetPath;
    this.head = turningPoint + (distanceMoved - distanceBack);
  }
}
