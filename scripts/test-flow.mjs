// Checks how the line flows: it always arrives, never jumps and never overshoots.
// Run with: node scripts/test-flow.mjs

import assert from "node:assert/strict";
import { test } from "node:test";
import { FlowMotion } from "../main-site/js/flow-motion.js";

const FRAME_SECONDS = 1 / 60;
const QUICKNESS = 20;
// Far more frames than any movement needs.
const MOST_FRAMES = 300;

// Lets the liquid flow until it arrives. Returns where it was at each frame.
function flowToTheEnd(motion) {
  const heads = [motion.head];
  while (!motion.hasArrived()) {
    assert.ok(heads.length < MOST_FRAMES, "the liquid never arrived");
    motion.advance(FRAME_SECONDS, QUICKNESS);
    heads.push(motion.head);
  }
  return heads;
}

// A path of this many squares along one row.
function createPath(squareCount) {
  return Array.from({ length: squareCount }, (unusedValue, square) => {
    return square;
  });
}

// A motion that has already filled a path.
function createFilledMotion(path) {
  const motion = new FlowMotion(path[0]);
  motion.setTarget(path, path.length - 1);
  motion.finish();
  return motion;
}

test("the line flows out without jumping or overshooting", () => {
  const motion = new FlowMotion(0);
  motion.setTarget(createPath(5), 4);
  const heads = flowToTheEnd(motion);
  for (let frame = 1; frame < heads.length; frame += 1) {
    const distance = heads[frame] - heads[frame - 1];
    assert.ok(distance >= 0 && distance < 0.6, `moved ${distance} in one frame`);
    assert.ok(heads[frame] <= 4);
  }
  assert.equal(motion.head, 4);
});

test("cutting a long line back drains it smoothly, in well under a second", () => {
  const motion = createFilledMotion(createPath(40));
  motion.setTarget(createPath(4), 3);
  const heads = flowToTheEnd(motion);
  assert.ok(heads.length > 15 && heads.length < 50, `took ${heads.length} frames`);
  for (let frame = 1; frame < heads.length; frame += 1) {
    assert.ok(heads[frame] <= heads[frame - 1]);
  }
  assert.deepEqual(motion.path, createPath(4));
});

test("a line on a new course runs back to the fork before it flows out", () => {
  const motion = createFilledMotion([0, 1, 2, 3, 4]);
  motion.setTarget([0, 1, 2, 12, 13, 14], 5);
  let hasTurned = false;
  let lowestHead = motion.head;
  while (!motion.hasArrived()) {
    motion.advance(FRAME_SECONDS, QUICKNESS);
    lowestHead = Math.min(lowestHead, motion.head);
    if (motion.path[3] === 12) {
      hasTurned = true;
    } else {
      // Still on the old course, which may not be left before the fork.
      assert.ok(!hasTurned && motion.head >= 2);
    }
  }
  assert.ok(hasTurned && lowestHead < 3);
  assert.equal(motion.head, 5);
});

test("a target that moves, like a finger, is followed without a jump", () => {
  const motion = new FlowMotion(0);
  const path = createPath(20);
  let lastHead = 0;
  for (let frame = 1; frame <= 120; frame += 1) {
    const finger = frame * 0.1;
    motion.setTarget(path.slice(0, Math.ceil(finger) + 1), finger);
    motion.advance(FRAME_SECONDS, 45);
    const distance = motion.head - lastHead;
    assert.ok(distance >= 0 && distance < 0.15, `moved ${distance} in one frame`);
    assert.ok(finger - motion.head < 0.35, `fell ${finger - motion.head} behind`);
    lastHead = motion.head;
  }
});

test("a slow screen shows the same movement as a fast one", () => {
  const slow = new FlowMotion(0);
  const fast = new FlowMotion(0);
  slow.setTarget(createPath(9), 8);
  fast.setTarget(createPath(9), 8);
  slow.advance(0.1, QUICKNESS);
  for (let frame = 0; frame < 20; frame += 1) {
    fast.advance(0.005, QUICKNESS);
  }
  assert.ok(Math.abs(slow.head - fast.head) < 0.001);
});
