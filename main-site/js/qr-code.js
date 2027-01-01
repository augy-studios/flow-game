// A small QR code maker, so that the join link can be scanned without any
// third party script. Byte mode, error correction level M, versions 1 to 10
// (up to 213 bytes of text).
//
// A QR code is a square grid of "modules" (black or white cells). The steps
// are: turn the text into bytes, add error correction bytes, draw the fixed
// patterns, fill the rest with the data, then flip cells with the best "mask"
// so that a camera can read it easily.

const BITS_PER_BYTE = 8;
// The dotted lines run along this row and this column.
const TIMING_LINE = 6;
// The format bits sit along this row and this column.
const FORMAT_LINE = 8;
const FORMAT_BIT_COUNT = 15;
const VERSION_BIT_COUNT = 18;
const FIRST_VERSION_WITH_VERSION_BITS = 7;
// GF(256) has this many values other than 0, so its powers repeat after them.
const FIELD_CYCLE_LENGTH = 255;
// Cells of white border that scanners need round the code.
const QUIET_ZONE_CELLS = 4;

// Penalty points, as the QR code standard sets them.
// A run of this many cells of one colour costs this much, and each further cell
// costs 1 more.
const SHORTEST_PENALISED_RUN = 5;
const SHORTEST_RUN_PENALTY = 3;
const SQUARE_BLOCK_PENALTY = 3;
const CORNER_LOOKALIKE_PENALTY = 40;
const DARK_BALANCE_PENALTY = 10;
const DARK_BALANCE_STEP_PERCENT = 5;
// A run of cells that looks like the middle of a corner square, either way round.
const CORNER_LOOKALIKES = ["10111010000", "00001011101"];

// One entry per version: error correction bytes per block, and the number of
// data bytes in each block. Version 1 is the first entry.
const VERSIONS = [
  { errorBytesPerBlock: 10, blockSizes: [16], alignmentCentres: [] },
  { errorBytesPerBlock: 16, blockSizes: [28], alignmentCentres: [6, 18] },
  { errorBytesPerBlock: 26, blockSizes: [44], alignmentCentres: [6, 22] },
  { errorBytesPerBlock: 18, blockSizes: [32, 32], alignmentCentres: [6, 26] },
  { errorBytesPerBlock: 24, blockSizes: [43, 43], alignmentCentres: [6, 30] },
  { errorBytesPerBlock: 16, blockSizes: [27, 27, 27, 27], alignmentCentres: [6, 34] },
  { errorBytesPerBlock: 18, blockSizes: [31, 31, 31, 31], alignmentCentres: [6, 22, 38] },
  { errorBytesPerBlock: 22, blockSizes: [38, 38, 39, 39], alignmentCentres: [6, 24, 42] },
  { errorBytesPerBlock: 22, blockSizes: [36, 36, 36, 37, 37], alignmentCentres: [6, 26, 46] },
  { errorBytesPerBlock: 26, blockSizes: [43, 43, 43, 43, 44], alignmentCentres: [6, 28, 50] },
];

// The 15 "format" bits for error correction level M, one value for each mask.
const FORMAT_BITS = [0x5412, 0x5125, 0x5e7c, 0x5b4b, 0x45f9, 0x40ce, 0x4f97, 0x4aa0];

// Versions 7 and above also print their version number as these 18 bits.
const VERSION_BITS = { 7: 0x07c94, 8: 0x085bc, 9: 0x09a99, 10: 0x0a4d3 };

// Each mask says which data cells get flipped.
const MASK_RULES = [
  (rowIndex, columnIndex) => {
    return (rowIndex + columnIndex) % 2 === 0;
  },
  (rowIndex) => {
    return rowIndex % 2 === 0;
  },
  (rowIndex, columnIndex) => {
    return columnIndex % 3 === 0;
  },
  (rowIndex, columnIndex) => {
    return (rowIndex + columnIndex) % 3 === 0;
  },
  (rowIndex, columnIndex) => {
    return (Math.floor(rowIndex / 2) + Math.floor(columnIndex / 3)) % 2 === 0;
  },
  (rowIndex, columnIndex) => {
    return ((rowIndex * columnIndex) % 2) + ((rowIndex * columnIndex) % 3) === 0;
  },
  (rowIndex, columnIndex) => {
    return (((rowIndex * columnIndex) % 2) + ((rowIndex * columnIndex) % 3)) % 2 === 0;
  },
  (rowIndex, columnIndex) => {
    return (((rowIndex + columnIndex) % 2) + ((rowIndex * columnIndex) % 3)) % 2 === 0;
  },
];

// Error correction uses arithmetic on bytes called GF(256). These two tables
// hold the powers of 2 and their reverse, so that multiplying is a lookup.
const POWERS = [];
const LOGARITHMS = new Array(FIELD_CYCLE_LENGTH + 1).fill(0);

// Fills the two tables.
function buildTables() {
  let value = 1;
  for (let exponent = 0; exponent < FIELD_CYCLE_LENGTH; exponent += 1) {
    POWERS[exponent] = value;
    LOGARITHMS[value] = exponent;
    value = value * 2;
    // Values must stay within one byte; 0x11d is the number QR codes use to wrap.
    if (value > FIELD_CYCLE_LENGTH) {
      value = value ^ 0x11d;
    }
  }
}
buildTables();

// Multiplies two bytes in GF(256).
function multiply(first, second) {
  if (first === 0 || second === 0) {
    return 0;
  }
  return POWERS[(LOGARITHMS[first] + LOGARITHMS[second]) % FIELD_CYCLE_LENGTH];
}

// Builds the divisor polynomial for a given number of error correction bytes.
function generatorPolynomial(degree) {
  let coefficients = [1];
  for (let exponent = 0; exponent < degree; exponent += 1) {
    const longerCoefficients = new Array(coefficients.length + 1).fill(0);
    coefficients.forEach((coefficient, position) => {
      // "^" is how GF(256) adds.
      longerCoefficients[position] ^= coefficient;
      longerCoefficients[position + 1] ^= multiply(coefficient, POWERS[exponent]);
    });
    coefficients = longerCoefficients;
  }
  return coefficients;
}

// Reed-Solomon: the error correction bytes are the remainder of a long division.
function errorCorrectionBytes(dataBytes, count) {
  const generator = generatorPolynomial(count);
  const remainder = new Array(count).fill(0);
  for (const dataByte of dataBytes) {
    const factor = dataByte ^ remainder[0];
    remainder.shift();
    remainder.push(0);
    for (let position = 0; position < count; position += 1) {
      remainder[position] ^= multiply(generator[position + 1], factor);
    }
  }
  return remainder;
}

// Adds up how many data bytes a version can hold.
function dataCapacity(version) {
  return VERSIONS[version - 1].blockSizes.reduce((total, size) => {
    return total + size;
  }, 0);
}

// The length of the text is written in 8 bits up to version 9, then 16 bits.
function lengthBitCount(version) {
  if (version < 10) {
    return BITS_PER_BYTE;
  }
  return BITS_PER_BYTE * 2;
}

// Picks the smallest version that holds the text.
function chooseVersion(byteCount) {
  for (let version = 1; version <= VERSIONS.length; version += 1) {
    // Four bits for the mode, then the length, then the text itself.
    const neededBits = 4 + lengthBitCount(version) + byteCount * BITS_PER_BYTE;
    if (neededBits <= dataCapacity(version) * BITS_PER_BYTE) {
      return version;
    }
  }
  throw new Error("The text is too long for a QR code");
}

// Appends the lowest "length" bits of a number, highest bit first.
function pushBits(bits, value, length) {
  for (let position = length - 1; position >= 0; position -= 1) {
    // Shift the wanted bit to the end, then keep only that bit.
    bits.push((value >> position) & 1);
  }
}

// Writes the header, the text and the padding as a list of data bytes.
function buildDataBytes(textBytes, version) {
  const capacityBits = dataCapacity(version) * BITS_PER_BYTE;
  const bits = [];
  // 0100 means byte mode.
  pushBits(bits, 0b0100, 4);
  pushBits(bits, textBytes.length, lengthBitCount(version));
  for (const textByte of textBytes) {
    pushBits(bits, textByte, BITS_PER_BYTE);
  }
  // Up to four zero bits mark the end, then fill up to a whole byte.
  const endOfMarker = Math.min(capacityBits, bits.length + 4);
  while (bits.length < endOfMarker) {
    bits.push(0);
  }
  while (bits.length % BITS_PER_BYTE !== 0) {
    bits.push(0);
  }

  const dataBytes = [];
  for (let start = 0; start < bits.length; start += BITS_PER_BYTE) {
    // Reads eight bits as a number written in base 2.
    dataBytes.push(parseInt(bits.slice(start, start + BITS_PER_BYTE).join(""), 2));
  }
  // Any space left is filled with these two bytes in turn.
  const padBytes = [0xec, 0x11];
  let padCount = 0;
  while (dataBytes.length < dataCapacity(version)) {
    dataBytes.push(padBytes[padCount % 2]);
    padCount += 1;
  }
  return dataBytes;
}

// Takes the first byte of every block, then the second of every block, and so on.
function takeInTurns(blocks) {
  const mixedBytes = [];
  const longestBlock = Math.max(
    ...blocks.map((block) => {
      return block.length;
    }),
  );
  for (let position = 0; position < longestBlock; position += 1) {
    for (const block of blocks) {
      if (position < block.length) {
        mixedBytes.push(block[position]);
      }
    }
  }
  return mixedBytes;
}

// Splits the data into blocks, protects each one and mixes them together.
function buildCodewords(dataBytes, version) {
  const { blockSizes, errorBytesPerBlock } = VERSIONS[version - 1];
  const dataBlocks = [];
  const errorBlocks = [];
  let start = 0;
  for (const size of blockSizes) {
    const block = dataBytes.slice(start, start + size);
    start += size;
    dataBlocks.push(block);
    errorBlocks.push(errorCorrectionBytes(block, errorBytesPerBlock));
  }
  return [...takeInTurns(dataBlocks), ...takeInTurns(errorBlocks)];
}

// Sets a cell that is part of a fixed pattern, so data never overwrites it.
function setFixed(grid, rowIndex, columnIndex, isDark) {
  if (rowIndex < 0 || columnIndex < 0 || rowIndex >= grid.size || columnIndex >= grid.size) {
    return;
  }
  grid.modules[rowIndex][columnIndex] = isDark;
  grid.isFixed[rowIndex][columnIndex] = true;
}

// Draws a square pattern of rings around a centre. "lightRings" lists the
// distances from the centre that are white.
function drawRings(grid, centreRow, centreColumn, radius, lightRings) {
  for (let rowOffset = -radius; rowOffset <= radius; rowOffset += 1) {
    for (let columnOffset = -radius; columnOffset <= radius; columnOffset += 1) {
      const distance = Math.max(Math.abs(rowOffset), Math.abs(columnOffset));
      const isDark = !lightRings.includes(distance);
      setFixed(grid, centreRow + rowOffset, centreColumn + columnOffset, isDark);
    }
  }
}

// Writes the format bits twice, next to the three big corner squares.
function drawFormatBits(grid, maskNumber) {
  const size = grid.size;
  const formatBits = FORMAT_BITS[maskNumber];
  for (let position = 0; position < FORMAT_BIT_COUNT; position += 1) {
    const isDark = ((formatBits >> position) & 1) === 1;

    // First copy, around the top left square (row and column 6 are skipped).
    // The bits go down column 8, then left along row 8.
    if (position < TIMING_LINE) {
      setFixed(grid, position, FORMAT_LINE, isDark);
    } else if (position < FORMAT_LINE) {
      setFixed(grid, position + 1, FORMAT_LINE, isDark);
    } else if (position === FORMAT_LINE) {
      setFixed(grid, FORMAT_LINE, TIMING_LINE + 1, isDark);
    } else {
      setFixed(grid, FORMAT_LINE, FORMAT_BIT_COUNT - 1 - position, isDark);
    }

    // Second copy, split between the other two squares.
    if (position < FORMAT_LINE) {
      setFixed(grid, FORMAT_LINE, size - 1 - position, isDark);
    } else {
      setFixed(grid, size - FORMAT_BIT_COUNT + position, FORMAT_LINE, isDark);
    }
  }
  // This one cell is always dark.
  setFixed(grid, size - FORMAT_LINE, FORMAT_LINE, true);
}

// Writes the version number in two small blocks (version 7 and above only).
function drawVersionBits(grid, version) {
  if (version < FIRST_VERSION_WITH_VERSION_BITS) {
    return;
  }
  for (let position = 0; position < VERSION_BIT_COUNT; position += 1) {
    const isDark = ((VERSION_BITS[version] >> position) & 1) === 1;
    const along = Math.floor(position / 3);
    // Three columns that end one clear cell before the corner square.
    const across = grid.size - 11 + (position % 3);
    setFixed(grid, along, across, isDark);
    setFixed(grid, across, along, isDark);
  }
}

// Creates the grid with every pattern that does not depend on the text.
function createGrid(version) {
  // Version 1 is 21 cells wide, and each version after it is 4 wider.
  const size = version * 4 + 17;
  const grid = { size: size, modules: [], isFixed: [] };
  for (let rowIndex = 0; rowIndex < size; rowIndex += 1) {
    grid.modules.push(new Array(size).fill(false));
    grid.isFixed.push(new Array(size).fill(false));
  }

  // Timing patterns: the dotted lines along row 6 and column 6.
  for (let position = 0; position < size; position += 1) {
    setFixed(grid, TIMING_LINE, position, position % 2 === 0);
    setFixed(grid, position, TIMING_LINE, position % 2 === 0);
  }

  // The three big corner squares, each with a white border: centre 3 cells in,
  // reaching 4 cells out, with light rings 2 and 4 cells from the centre.
  drawRings(grid, 3, 3, 4, [2, 4]);
  drawRings(grid, 3, size - 4, 4, [2, 4]);
  drawRings(grid, size - 4, 3, 4, [2, 4]);

  // Small alignment squares, except where the big squares already are.
  const centres = VERSIONS[version - 1].alignmentCentres;
  const firstCentre = centres[0];
  const lastCentre = centres[centres.length - 1];
  for (const centreRow of centres) {
    for (const centreColumn of centres) {
      const isTopLeft = centreRow === firstCentre && centreColumn === firstCentre;
      const isTopRight = centreRow === firstCentre && centreColumn === lastCentre;
      const isBottomLeft = centreRow === lastCentre && centreColumn === firstCentre;
      // A small square reaches 2 cells out and has one light ring.
      if (!isTopLeft && !isTopRight && !isBottomLeft) {
        drawRings(grid, centreRow, centreColumn, 2, [1]);
      }
    }
  }

  // Reserves the format cells now; the real mask number is written later.
  drawFormatBits(grid, 0);
  drawVersionBits(grid, version);
  return grid;
}

// Fills the free cells two columns at a time, zigzagging up and down from the
// bottom right corner.
function placeCodewords(grid, codewords) {
  const bits = [];
  for (const codeword of codewords) {
    pushBits(bits, codeword, BITS_PER_BYTE);
  }

  let bitIndex = 0;
  let goingUp = true;
  for (let rightColumn = grid.size - 1; rightColumn > 0; rightColumn -= 2) {
    // This column is the timing pattern, so step over it.
    if (rightColumn === TIMING_LINE) {
      rightColumn = TIMING_LINE - 1;
    }
    for (let step = 0; step < grid.size; step += 1) {
      let rowIndex = step;
      if (goingUp) {
        rowIndex = grid.size - 1 - step;
      }
      for (const columnIndex of [rightColumn, rightColumn - 1]) {
        if (!grid.isFixed[rowIndex][columnIndex]) {
          // Any cells left over after the last bit stay white.
          grid.modules[rowIndex][columnIndex] = bits[bitIndex] === 1;
          bitIndex += 1;
        }
      }
    }
    goingUp = !goingUp;
  }
}

// Flips the data cells chosen by a mask. Running it twice undoes it.
function applyMask(grid, maskNumber) {
  for (let rowIndex = 0; rowIndex < grid.size; rowIndex += 1) {
    for (let columnIndex = 0; columnIndex < grid.size; columnIndex += 1) {
      if (!grid.isFixed[rowIndex][columnIndex] && MASK_RULES[maskNumber](rowIndex, columnIndex)) {
        grid.modules[rowIndex][columnIndex] = !grid.modules[rowIndex][columnIndex];
      }
    }
  }
}

// Penalty for one row or column, written as a string of 1 (dark) and 0 (light).
function linePenalty(line) {
  let penalty = 0;
  // The pattern matches five or more of the same character in a row.
  const runs = line.match(/0{5,}|1{5,}/g);
  if (runs) {
    for (const run of runs) {
      penalty += SHORTEST_RUN_PENALTY + run.length - SHORTEST_PENALISED_RUN;
    }
  }
  // Shapes that look like a corner square would confuse a camera.
  const lookalikeLength = CORNER_LOOKALIKES[0].length;
  for (let start = 0; start + lookalikeLength <= line.length; start += 1) {
    if (CORNER_LOOKALIKES.includes(line.slice(start, start + lookalikeLength))) {
      penalty += CORNER_LOOKALIKE_PENALTY;
    }
  }
  return penalty;
}

// Scores how hard a grid is to read. A lower score is better.
function penaltyScore(modules) {
  const size = modules.length;
  let penalty = 0;
  let darkCount = 0;

  for (let lineNumber = 0; lineNumber < size; lineNumber += 1) {
    let rowText = "";
    let columnText = "";
    for (let position = 0; position < size; position += 1) {
      rowText += Number(modules[lineNumber][position]);
      columnText += Number(modules[position][lineNumber]);
      if (modules[lineNumber][position]) {
        darkCount += 1;
      }
    }
    penalty += linePenalty(rowText) + linePenalty(columnText);
  }

  // Blocks of 2 by 2 cells in one colour.
  for (let rowIndex = 0; rowIndex < size - 1; rowIndex += 1) {
    for (let columnIndex = 0; columnIndex < size - 1; columnIndex += 1) {
      const colour = modules[rowIndex][columnIndex];
      if (
        modules[rowIndex][columnIndex + 1] === colour &&
        modules[rowIndex + 1][columnIndex] === colour &&
        modules[rowIndex + 1][columnIndex + 1] === colour
      ) {
        penalty += SQUARE_BLOCK_PENALTY;
      }
    }
  }

  // Too many or too few dark cells overall: 10 points per 5 percent from half.
  const darkPercentage = (darkCount * 100) / (size * size);
  const stepsFromHalf = Math.floor(Math.abs(darkPercentage - 50) / DARK_BALANCE_STEP_PERCENT);
  penalty += stepsFromHalf * DARK_BALANCE_PENALTY;
  return penalty;
}

// Returns the QR code as rows of true (dark) and false (light), without a border.
export function createQrCodeMatrix(text) {
  const textBytes = Array.from(new TextEncoder().encode(text));
  const version = chooseVersion(textBytes.length);
  const grid = createGrid(version);
  placeCodewords(grid, buildCodewords(buildDataBytes(textBytes, version), version));

  // Try all eight masks and keep the one with the lowest penalty.
  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let maskNumber = 0; maskNumber < MASK_RULES.length; maskNumber += 1) {
    applyMask(grid, maskNumber);
    drawFormatBits(grid, maskNumber);
    const penalty = penaltyScore(grid.modules);
    if (penalty < bestPenalty) {
      bestMask = maskNumber;
      bestPenalty = penalty;
    }
    applyMask(grid, maskNumber);
  }

  applyMask(grid, bestMask);
  drawFormatBits(grid, bestMask);
  return grid.modules;
}

// Makes an SVG element with the given name and attributes.
function createSvgElement(name, attributes) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", name);
  for (const [attributeName, value] of Object.entries(attributes)) {
    element.setAttribute(attributeName, value);
  }
  return element;
}

// Draws the QR code as an SVG picture. It is always black on white, with the
// white border that scanners need.
export function createQrCodeSvg(text) {
  const matrix = createQrCodeMatrix(text);
  const fullSize = matrix.length + QUIET_ZONE_CELLS * 2;

  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${fullSize} ${fullSize}`,
    role: "img",
    "aria-label": "QR code of the join link",
    "shape-rendering": "crispEdges",
  });
  svg.appendChild(createSvgElement("rect", { width: fullSize, height: fullSize, fill: "white" }));

  // One path holds a 1 by 1 square for every dark cell.
  let pathData = "";
  matrix.forEach((row, rowIndex) => {
    row.forEach((isDark, columnIndex) => {
      if (isDark) {
        // Move to the cell, then draw round its four sides.
        pathData += `M${columnIndex + QUIET_ZONE_CELLS} ${rowIndex + QUIET_ZONE_CELLS}h1v1h-1z`;
      }
    });
  });
  svg.appendChild(createSvgElement("path", { d: pathData, fill: "black" }));
  return svg;
}
