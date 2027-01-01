// Small helpers shared by everything that draws on the board. The drawing is
// SVG, where one square is one unit wide.

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

// From the edge of a square to its middle.
export const HALF_SQUARE = 0.5;

// Makes one SVG element with the given attributes.
export function createSvgElement(name, attributes) {
  const element = document.createElementNS(SVG_NAMESPACE, name);
  for (const [attributeName, value] of Object.entries(attributes)) {
    element.setAttribute(attributeName, value);
  }
  return element;
}

// The middle of a square, in squares from the top left corner.
export function getSquareMiddle(boardSize, square) {
  const columnIndex = square % boardSize;
  const rowIndex = Math.floor(square / boardSize);
  return { left: columnIndex + HALF_SQUARE, top: rowIndex + HALF_SQUARE };
}
