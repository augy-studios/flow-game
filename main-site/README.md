# The uwuFlow site

Plain HTML, CSS and JavaScript modules. Vercel serves this folder as it is and
runs the files in `api/` as server functions.

## How to play

- Drag from 1, square to square, up, down or sideways. The numbers come in
  order and the last one comes last.
- The line cannot cross a wall or itself, and has to fill every square.
- Drag back to take squares off, or touch the line to carry on from there.
- Tap an empty square straight ahead of the line's end to go right to it.
- Undo takes back a whole stroke and has no limit.
- A hint cuts a wrong line back to where it was right, or shows the way on.
- On a keyboard: arrow keys, Backspace to undo and H for a hint.
- Every touch of the board gives a short vibration, on devices that can.
- The line flows after the finger like liquid, and drains back when it is cut or
  undone. Nothing moves for players who ask their device for less motion.
- A solved board stays lit while a shimmer runs from 1 to the last number. Then
  the score and the button for the next level fill the screen, with the replay
  below. It starts once it is scrolled into view.

## Levels

Each difficulty has its own run of levels, kept in the browser. The board grows
after every five levels.

| Difficulty | First board | Largest board |
| --- | --- | --- |
| Easy | 5 by 5 | 6 by 6 |
| Medium | 6 by 6 | 7 by 7 |
| Hard | 7 by 7 | 8 by 8 |

A seed such as `M12-BCDF-GHJK` holds the difficulty, the level and the puzzle,
so it always makes the same board. A pasted seed is unranked and does not move
the player on, because its answer could be known already.

## Scores

`js/score.js` is the only place scores are worked out.

| Part | Worth |
| --- | --- |
| Numbers | 10 for reaching 2, 20 for reaching 3, and so on |
| A quick turn | Up to 50% more for that number: all of it within 1.5 seconds, none after 20 |
| Solving the board | 200 |
| Board size | 100% for 5 by 5, 150% for 6 by 6, 210% for 7 by 7, 280% for 8 by 8 |
| Level | 1% more for each level, up to double |
| Finishing quickly | Up to 200% more |
| Each hint | A quarter off, down to a quarter of the score |

A turn is all the time spent on the way to a number, wrong tries included, so
undoing and drawing the same part again earns nothing extra.

A level dealt offline has no bonuses for quick turns or finishing quickly,
because the server did not see it start.

## Leaderboards

Best score is each name's best single level. Total points adds up every level
under a name. Top level is the highest level reached in a difficulty with none
skipped.

## Checking scores

The server deals each online level and notes the time. When a level is solved
the browser sends its moves, never a score. The server plays the moves again
with the same code and works the score out itself. It refuses moves that are not
allowed, boards that are not solved, times longer than the server saw pass, and
play too fast for a hand. Each browser can record a level once.

This stops simple cheating. It cannot stop a program that solves the board and
draws at a human pace, which no game in a browser can rule out. Levels solved
offline are the easiest to fake, which is why they earn less.

## The files

| File | What it does |
| --- | --- |
| `index.html` | Every screen and dialog. |
| `sw.js` | Saves the site for offline play. |
| `css/theme.css` | Colours, light and dark mode, and shared building blocks. |
| `css/liquid-glass.css` | The liquid glass on the top bar and dialogs. |
| `css/style.css` | Everything else, the board included. |
| `js/app.js` | Starts the page and opens links. Start reading here. |
| `js/puzzle.js`, `seed.js`, `levels.js` | Making puzzles. |
| `js/game-state.js` | One board and what each move does to it. |
| `js/score.js` | Scores. |
| `js/solo-game.js`, `progress.js` | Solo levels from start to result. |
| `js/game-screen.js`, `board-view.js`, `result-panel.js`, `game-ending.js` | The game screen, and what comes after a game. |
| `js/flow-line.js`, `flow-motion.js`, `board-drawing.js` | The line, drawn as flowing liquid. |
| `js/replay-format.js`, `replay-player.js`, `share-replay.js` | Replays. |
| `js/queue.js`, `api.js` | Sending solved levels to the server. |
| `js/party-game.js`, `party.js`, `p2p.js`, `qr-code.js` | Parties. |
| `js/leaderboard.js`, `settings.js`, `theme.js` | The dialogs. |
| `js/glass.js`, `glass-page.js`, `glass-blobs.js` | The liquid glass. |
| `js/ui.js`, `storage.js`, `icons.js`, `haptics.js` | Small helpers. |
| `api/level/` | Starts a level and checks a solved one. |
| `api/leaderboard/` | Reads the leaderboards, and adds or checks a name. |
| `api/replay/` | Saves and reads shared replays. |
| `api/turn.js` | Short-lived passwords for the relay. |

The server uses `puzzle.js`, `seed.js`, `levels.js`, `game-state.js`, `score.js`
and `replay-format.js` too, so they must not touch the page.

## Parties

A party is a race: everyone gets the same board on their own device. The host's
device runs it in `party-game.js`. A guest's moves show at once on their own
board and are sent to the host, who plays them again and keeps the time. The
host sends everyone the standings twenty times a second, and a guest who
reloads gets their board back. A solved board beats an unsolved one, then the
higher score wins, then the faster time. Parties are not ranked. A player who
drops out keeps their seat, and a race waits 30 seconds for them.

## Replays

A replay is the list of moves with their times. When one is shared online it is
saved on the server and the link is short, such as `/r/abcd2345`. Without a
connection the whole game goes into the link itself.
