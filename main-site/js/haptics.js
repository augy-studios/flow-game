// Short vibrations for touches on the board, on devices that can. Safari does
// not let a website vibrate, so iPhones and iPads stay still.

const TOUCH_MILLISECONDS = 12;
const NUMBER_MILLISECONDS = 24;
const SOLVED_PATTERN = [30, 60, 50];

// Vibrates, if this device and browser allow it. `pattern` is a length, or a
// list of lengths that are on and off in turn.
function vibrate(pattern) {
  if (typeof navigator.vibrate === "function") {
    navigator.vibrate(pattern);
  }
}

// A finger has touched the board, or has dragged the line to another square.
export function vibrateForTouch() {
  vibrate(TOUCH_MILLISECONDS);
}

// The line has reached a number.
export function vibrateForNumber() {
  vibrate(NUMBER_MILLISECONDS);
}

// The board is solved.
export function vibrateForSolved() {
  vibrate(SOLVED_PATTERN);
}
