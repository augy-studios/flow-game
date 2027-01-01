// Checks every .js, .mjs, .html, .css and .sql file for the house style:
//   - no ternaries, and no && or || used as a statement
//   - no ?. and no ??
//   - every arrow function has a block body
//   - names are whole words
//   - no em dashes and no emoji
//   - no CSS gradients outside liquid-glass.css
// Run with: node scripts/check-style.mjs   (or name files to check only those)

import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY = join(dirname(fileURLToPath(import.meta.url)), "..");
const SKIPPED_FOLDERS = ["docs", "vendor", "node_modules", ".git"];
const CHECKED_TYPES = [".js", ".mjs", ".html", ".css", ".sql"];

const SHORT_FORMS = new Set(
  (
    "btn msg cfg ctx req res err opts idx prev pos cb fn evt elem el val num str " +
    "arr obj tmp cur len cnt ms sec"
  ).split(" "),
);
const ALLOWED_NAMES = new Set(["id"]);

// SQL words of one or two letters that are not names.
const SQL_SHORT_KEYWORDS = new Set("as at by do id if in is no of on or to".split(" "));

// After one of these words, a slash starts a regular expression.
const WORDS_BEFORE_REGULAR_EXPRESSION = new Set("return typeof instanceof in of new delete void throw case else yield await do".split(" "));

// Words that have brackets after them but do not declare parameters.
const NOT_FUNCTION_NAMES = new Set("if for while switch with return await typeof new".split(" "));

// A statement starting with one of these is not "a condition used to run something".
const STATEMENT_WORDS = new Set(
  "const let var return if for while do switch throw export import case default break continue try class function".split(" "),
);

// The operators that give something a new value.
const ASSIGNMENTS = new Set(["=", "+=", "-=", "*=", "/=", "%=", "**=", "<<=", ">>=", ">>>=", "&=", "|=", "^="]);

// Longest first, so that "??=" is not read as "??" and then "=".
const PUNCTUATORS = [
  ">>>=", "...", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=",
  "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "++", "--", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
  "<<", ">>", "**",
];

// The brackets that open and close a group.
const OPENERS = new Set(["(", "[", "{"]);
const CLOSERS = new Set([")", "]", "}"]);

// Where a quoted string that starts at `start` ends.
function endOfQuoted(source, start) {
  const quote = source[start];
  let index = start + 1;
  while (index < source.length && source[index] !== quote && source[index] !== "\n") {
    if (source[index] === "\\") {
      index += 1;
    }
    index += 1;
  }
  return index + 1;
}

// Whether there is a digit at this position.
function isDigit(source, position) {
  // Matches one digit.
  return position < source.length && /[0-9]/.test(source[position]);
}

// Where a regular expression that starts at `start` ends, flags included.
function endOfRegularExpression(source, start) {
  let index = start + 1;
  let isInClass = false;
  while (index < source.length && source[index] !== "\n") {
    const character = source[index];
    if (character === "\\") {
      index += 1;
    } else if (character === "[") {
      isInClass = true;
    } else if (character === "]") {
      isInClass = false;
    } else if (character === "/" && !isInClass) {
      break;
    }
    index += 1;
  }
  index += 1;
  // The flags are small letters.
  while (index < source.length && /[a-z]/.test(source[index])) {
    index += 1;
  }
  return index;
}

// Whether a slash that follows this token starts a regular expression. If not,
// it is a division sign.
function startsRegularExpression(previous) {
  if (!previous) {
    return true;
  }
  if (previous.type === "word") {
    return WORDS_BEFORE_REGULAR_EXPRESSION.has(previous.text);
  }
  if (previous.type === "value") {
    return false;
  }
  return !CLOSERS.has(previous.text);
}

// Splits JavaScript into words, punctuation and values. Comments are dropped,
// strings become one value each, and the code inside ${} in a template is kept.
export function tokenize(source, firstLine = 1) {
  const tokens = [];
  // Holds "template" for a ${ that is open, "brace" for any other bracket.
  const braceStack = [];
  let line = firstLine;
  let isOnNewLine = true;
  let index = 0;

  // Keeps one token.
  function add(type, text) {
    tokens.push({ type, text, line, isOnNewLine });
    isOnNewLine = false;
  }

  // Moves past text that is not kept, counting its lines.
  function skipTo(end) {
    for (let position = index; position < end; position += 1) {
      if (source[position] === "\n") {
        line += 1;
        isOnNewLine = true;
      }
    }
    index = end;
  }

  // Reads template text from `index` up to its closing backtick or next ${.
  function readTemplate() {
    let end = index;
    while (end < source.length && source[end] !== "`") {
      if (source[end] === "\\") {
        end += 1;
      } else if (source[end] === "$" && source[end + 1] === "{") {
        skipTo(end + 2);
        add("punctuation", "(");
        braceStack.push("template");
        return;
      }
      end += 1;
    }
    skipTo(end + 1);
    add("value", "`");
  }

  while (index < source.length) {
    const character = source[index];
    const rest = source.slice(index, index + 4);

    // Matches one space, tab or line break.
    if (/\s/.test(character)) {
      skipTo(index + 1);
    } else if (rest.startsWith("//")) {
      let end = source.indexOf("\n", index);
      if (end < 0) {
        end = source.length;
      }
      index = end;
    } else if (rest.startsWith("/*")) {
      let end = source.indexOf("*/", index + 2);
      if (end < 0) {
        end = source.length;
      }
      skipTo(end + 2);
    } else if (character === '"' || character === "'") {
      add("value", character);
      index = endOfQuoted(source, index);
    } else if (character === "`") {
      index += 1;
      readTemplate();
    } else if (character === "/" && startsRegularExpression(tokens[tokens.length - 1])) {
      add("value", "/");
      index = endOfRegularExpression(source, index);
    } else if (/[\p{ID_Start}$_]/u.test(character)) {
      // Both patterns match the characters a name may be made of.
      const word = /^[\p{ID_Continue}$]+/u.exec(source.slice(index))[0];
      add("word", word);
      index += word.length;
    } else if (isDigit(source, index) || (character === "." && isDigit(source, index + 1))) {
      // Matches a number: hexadecimal, binary or octal, or a decimal that may
      // have a point and an exponent. A final "n" marks a big integer.
      const number = /^(0[xXbBoO][0-9a-fA-F_]+|[0-9_]*\.?[0-9_]*([eE][+-]?[0-9]+)?)n?/.exec(source.slice(index))[0];
      add("value", number);
      index += Math.max(1, number.length);
    } else if (character === "}" && braceStack[braceStack.length - 1] === "template") {
      braceStack.pop();
      add("punctuation", ")");
      index += 1;
      readTemplate();
    } else {
      let text = PUNCTUATORS.find((candidate) => {
        return source.startsWith(candidate, index);
      });
      if (text === undefined) {
        text = character;
      }
      // "a?.5:1" is a ternary, not optional chaining.
      if (text === "?." && isDigit(source, index + 2)) {
        text = "?";
      }
      if (text === "{") {
        braceStack.push("brace");
      } else if (text === "}") {
        braceStack.pop();
      }
      add("punctuation", text);
      index += text.length;
    }
  }
  return tokens;
}

// The index of the bracket that closes the one at `open`.
function matchingClose(tokens, open) {
  let depth = 0;
  for (let index = open; index < tokens.length; index += 1) {
    if (OPENERS.has(tokens[index].text)) {
      depth += 1;
    } else if (CLOSERS.has(tokens[index].text)) {
      depth -= 1;
      if (depth === 0) {
        return index;
      }
    }
  }
  return tokens.length - 1;
}

// Whether a new line ends the statement, as happens without a semicolon.
function endsByNewLine(tokens, index) {
  const token = tokens[index];
  const before = tokens[index - 1];
  if (!token.isOnNewLine || !before || token.type !== "word") {
    return false;
  }
  return before.type !== "punctuation" || CLOSERS.has(before.text);
}

// Skips an expression, such as a default value. Returns the index of the "," or
// closer or ";" that ends it.
function skipExpression(tokens, start) {
  let index = start;
  while (index < tokens.length) {
    const text = tokens[index].text;
    if (OPENERS.has(text)) {
      index = matchingClose(tokens, index) + 1;
      continue;
    }
    if (text === "," || text === ";" || CLOSERS.has(text)) {
      break;
    }
    if (index > start && endsByNewLine(tokens, index)) {
      break;
    }
    index += 1;
  }
  return index;
}

// Reads one thing being declared: a name, { a, b } or [a, b]. Adds the names
// to `names` and returns the index just after it.
function readPattern(tokens, start, names) {
  let index = start;
  if (tokens[index] && tokens[index].text === "...") {
    index += 1;
  }
  const token = tokens[index];
  if (!token) {
    return index;
  }
  if (token.type === "word") {
    names.push(token);
    return index + 1;
  }
  if (token.text !== "{" && token.text !== "[") {
    return index;
  }
  const close = matchingClose(tokens, index);
  index += 1;
  while (index < close) {
    if (tokens[index].text === ",") {
      index += 1;
      continue;
    }
    // "key: name" declares only the name.
    const next = tokens[index + 1];
    if (token.text === "{" && tokens[index].text === "[") {
      index = matchingClose(tokens, index) + 2;
    } else if (token.text === "{" && next && next.text === ":") {
      index += 2;
    }
    index = readPattern(tokens, index, names);
    if (tokens[index] && tokens[index].text === "=") {
      index = skipExpression(tokens, index + 1);
    }
    if (tokens[index] && index < close && tokens[index].text !== ",") {
      index += 1;
    }
  }
  return close + 1;
}

// The names in a list of parameters, between `open` and its closing bracket.
function readParameters(tokens, open, names) {
  const close = matchingClose(tokens, open);
  let index = open + 1;
  while (index < close) {
    index = readPattern(tokens, index, names);
    if (tokens[index] && tokens[index].text === "=") {
      index = skipExpression(tokens, index + 1);
    }
    index += 1;
  }
}

// const, let and var, with every name in a list of them.
function readVariables(tokens, start, names) {
  let index = start + 1;
  while (index < tokens.length) {
    index = readPattern(tokens, index, names);
    if (tokens[index] && tokens[index].text === "=") {
      index = skipExpression(tokens, index + 1);
    }
    if (!tokens[index] || tokens[index].text !== ",") {
      return;
    }
    index += 1;
  }
}

// import name, * as name, { other as name }
function readImport(tokens, start, names) {
  let index = start + 1;
  if (tokens[index] && (tokens[index].text === "(" || tokens[index].text === ".")) {
    return;
  }
  while (index < tokens.length && tokens[index].type !== "value") {
    const token = tokens[index];
    const next = tokens[index + 1];
    const isName = token.type === "word" && token.text !== "from" && token.text !== "as";
    if (isName && next && next.text !== "as") {
      names.push(token);
    }
    index += 1;
  }
}

// Whether the bracket at `open` holds the parameters of a function.
function isParameterList(tokens, open) {
  const close = matchingClose(tokens, open);
  const after = tokens[close + 1];
  const before = tokens[open - 1];
  if (after && after.text === "=>") {
    return true;
  }
  if (before && before.text === "function") {
    return true;
  }
  if (!after || after.text !== "{" || !before) {
    return false;
  }
  // "name(...) {" is a method or a function, unless the name is "if" and so on.
  const isNamed = before.type === "word" && !NOT_FUNCTION_NAMES.has(before.text);
  return isNamed || before.text === "]";
}

// Every name the code declares, as the token that declares it.
export function declaredNames(tokens) {
  const names = [];
  tokens.forEach((token, index) => {
    const next = tokens[index + 1];
    const before = tokens[index - 1];
    const isProperty = before && (before.text === "." || before.text === "?.");
    if (token.text === "(" && isParameterList(tokens, index)) {
      readParameters(tokens, index, names);
    } else if (token.type !== "word" || isProperty) {
      return;
    } else if (token.text === "const" || token.text === "let" || token.text === "var") {
      readVariables(tokens, index, names);
    } else if ((token.text === "function" || token.text === "class") && next && next.type === "word") {
      names.push(next);
    } else if (token.text === "import") {
      readImport(tokens, index, names);
    } else if (next && next.text === "=>") {
      names.push(token);
    }
  });
  return names;
}

// Why a name is not a whole word, or "" when it is fine.
function nameProblem(name) {
  if (ALLOWED_NAMES.has(name)) {
    return "";
  }
  if (name.length <= 2) {
    return `name "${name}" is too short`;
  }
  // The words inside camelCase and UPPER_SNAKE_CASE names.
  // Matches a run of capitals, or one word that may start with a capital.
  let words = name.match(/[A-Z]+(?![a-z])|[A-Z]?[a-z]+/g);
  if (words === null) {
    words = [];
  }
  const shortForm = words.find((word) => {
    return SHORT_FORMS.has(word.toLowerCase());
  });
  if (shortForm) {
    return `name "${name}" uses the short form "${shortForm.toLowerCase()}"`;
  }
  return "";
}

// The indexes where a statement starts.
function statementStarts(tokens) {
  const starts = [0];
  tokens.forEach((token, index) => {
    if (token.text === ";" || token.text === "{" || token.text === "}") {
      starts.push(index + 1);
    } else if (token.text === "else") {
      starts.push(index + 1);
    } else if (token.text === "(") {
      const before = tokens[index - 1];
      if (before && (before.text === "if" || before.text === "while" || before.text === "for")) {
        starts.push(matchingClose(tokens, index) + 1);
      }
    }
  });
  return starts;
}

// The && or || that makes a statement run something on a condition, if any.
function conditionInStatement(tokens, start) {
  const first = tokens[start];
  if (!first || STATEMENT_WORDS.has(first.text)) {
    return null;
  }
  // Starting with an operator or "key:" means this is not a statement.
  if (first.type === "punctuation" && first.text !== "(" && first.text !== "!") {
    return null;
  }
  if (tokens[start + 1] && tokens[start + 1].text === ":") {
    return null;
  }
  let index = start;
  while (index < tokens.length) {
    const text = tokens[index].text;
    if (text === "&&" || text === "||") {
      return tokens[index];
    }
    if (ASSIGNMENTS.has(text) || text === ";" || text === "," || text === "=>" || CLOSERS.has(text)) {
      return null;
    }
    if (OPENERS.has(text)) {
      index = matchingClose(tokens, index) + 1;
    } else {
      index += 1;
    }
    if (tokens[index] && endsByNewLine(tokens, index)) {
      return null;
    }
  }
  return null;
}

// Reports the style problems in a piece of JavaScript.
function checkJavaScript(source, firstLine, report) {
  const tokens = tokenize(source, firstLine);
  for (const [tokenIndex, token] of tokens.entries()) {
    if (token.text === "?") {
      report(token.line, "ternary");
    }
    if (token.text === "?." || token.text === "??") {
      report(token.line, `"${token.text}" in place of an if`);
    }
    const next = tokens[tokenIndex + 1];
    if (token.text === "=>" && next && next.text !== "{") {
      report(token.line, "arrow function without a block body");
    }
    if (token.text === "&&=" || token.text === "||=" || token.text === "??=") {
      report(token.line, `"${token.text}" used as an if`);
    }
  }
  for (const name of declaredNames(tokens)) {
    const problem = nameProblem(name.text);
    if (problem) {
      report(name.line, problem);
    }
  }
  for (const start of statementStarts(tokens)) {
    const condition = conditionInStatement(tokens, start);
    if (condition) {
      report(condition.line, `"${condition.text}" used as a statement`);
    }
  }
}

// The line number of a character position, counting from 1.
function lineOfPosition(source, position) {
  return source.slice(0, position).split("\n").length;
}

// The scripts written inside a page.
function checkHtml(source, report) {
  // Matches a script element, keeping its attributes and its code.
  const scripts = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  for (const found of source.matchAll(scripts)) {
    const [whole, attributes, code] = found;
    // Matches the types that hold data and not code.
    if (/type\s*=\s*["'](application\/(ld\+)?json|importmap)["']/i.test(attributes)) {
      continue;
    }
    const codeStart = found.index + whole.indexOf(">") + 1;
    checkJavaScript(code, lineOfPosition(source, codeStart), report);
  }
}

// Blanks out comments and strings, keeping the line breaks.
function blankSqlCommentsAndStrings(source) {
  // Matches a line comment, a block comment or a quoted string.
  const commentsAndStrings = /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'/g;
  return source.replace(commentsAndStrings, (found) => {
    // Matches every character except a line break.
    return found.replace(/[^\n]/g, " ");
  });
}

// Reports the names in SQL that are not whole words.
function checkSql(source, report) {
  const lines = blankSqlCommentsAndStrings(source).split("\n");
  lines.forEach((text, index) => {
    // Matches each whole word that does not start with a digit.
    let words = text.match(/\b[a-z_][a-z0-9_]*\b/gi);
    if (words === null) {
      words = [];
    }
    for (const word of words) {
      const lower = word.toLowerCase();
      if (SQL_SHORT_KEYWORDS.has(lower)) {
        continue;
      }
      const problem = nameProblem(lower);
      if (problem) {
        report(index + 1, problem);
      }
    }
  });
}

// Checks that apply to the raw text of every file.
function checkText(source, fileName, report) {
  source.split("\n").forEach((text, index) => {
    if (text.includes("\u2014") || text.includes("&" + "mdash;")) {
      report(index + 1, "em dash");
    }
    // Matches emoji and other picture symbols.
    if (/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]|\p{Emoji_Presentation}/u.test(text)) {
      report(index + 1, "emoji");
    }
    // The pattern matches the start of a CSS gradient function.
    if (fileName !== "liquid-glass.css" && /(linear|radial|conic)-gradient\s*\(/.test(text)) {
      report(index + 1, "CSS gradient");
    }
  });
}

// All the problems in one file, as { line, text }.
export function checkSource(source, fileName) {
  const problems = [];
  // Notes one problem.
  function report(line, text) {
    problems.push({ line, text });
  }
  checkText(source, fileName, report);
  const type = extname(fileName);
  if (type === ".js" || type === ".mjs") {
    checkJavaScript(source, 1, report);
  } else if (type === ".html") {
    checkHtml(source, report);
  } else if (type === ".sql") {
    checkSql(source, report);
  }
  return problems.sort((first, second) => {
    return first.line - second.line;
  });
}

// Every file to check in a folder and the folders inside it.
function listFiles(folder) {
  const files = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    if (statSync(path).isDirectory()) {
      if (!SKIPPED_FOLDERS.includes(name)) {
        files.push(...listFiles(path));
      }
    } else if (CHECKED_TYPES.includes(extname(name)) && !name.startsWith("404.")) {
      files.push(path);
    }
  }
  return files;
}

// Checks the named files, or the whole repository, and prints what it finds.
function main(namedFiles) {
  let files = namedFiles.map((name) => {
    return resolve(name);
  });
  if (files.length === 0) {
    files = listFiles(REPOSITORY);
  }
  let problemCount = 0;
  for (const path of files) {
    for (const problem of checkSource(readFileSync(path, "utf8"), basename(path))) {
      console.error(`${relative(REPOSITORY, path)}:${problem.line}: ${problem.text}`);
      problemCount += 1;
    }
  }
  if (problemCount > 0) {
    console.error(`${problemCount} style problem(s).`);
    process.exitCode = 1;
    return;
  }
  console.log(`Style is fine: ${files.length} files checked.`);
}

// Runs only when started from the command line, not when imported.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
