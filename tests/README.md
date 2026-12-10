# Tests

Two kinds, run separately.

## When to run them

**Not on every change.** Small edits (styling, copy, a tweak to one control) are made and left; the tests are for
larger changes, where something else could have broken without showing:

| Run | After | Takes |
|---|---|---|
| `npm test` (unit + data) | changing the saved formats, the migrations, the plane maths or picture geometry, or pasting new defaults into `rooms/` | under a second |
| `npm run test:ui` (the pages in a browser) | a larger change to how a page works: painting and undo, the tabs, the composer, saving and loading, room stepping; a refactor that moves code between files | about 20 seconds |
| one UI file only: `npx playwright test compose` | a change to just that part | a few seconds |

## Unit and data tests: `npm test` (`node --test tests/`)

Node's own test runner, nothing to install (Node 22 or later):

- `logic.test.mjs`: the pure logic both pages stand on: the saved variants format (`variants.js`), the JSON layout
  (`helpers.js`), the plane maths (`homography.js`, `plane-view.js`) and the pictures' geometry (`compose.js`).
- `data.test.mjs`: the shipped data holds together: rooms 01 to 10 each with a photo, every composition on a zone of
  its room that has a plane, every picture named a file in the project, the files laid out as the copy buttons
  write them, the moved uploads pointing at files that are there.
- `storage.test.mjs`: what a browser saved, carried forward: the rooms' renaming (once), the moved uploads, stored
  rooms over shipped ones. With a stand-in `localStorage` and `fetch`.

## UI tests: `npm run test:ui` (`npx playwright test`)

The pages in a real Chromium, headless, with a real mouse and keyboard (`tests/ui/*.spec.mjs`). Playwright starts
its own server (`tests/ui/serve.mjs`, port 8150) and every test gets a fresh browser: empty storage, so nothing you
saved in your own browser is touched or read.

Once per machine: `npm install`, then `npx playwright install chromium` (about 125 MB).

- `main.spec.mjs`: the page loads without errors; the arrows and the titlebar step the rooms; brush strokes paint,
  undo takes them back to the exact clean wall and redo brings them back; another room starts unpainted; a zone
  drawn by its corners, undone and redone, is kept for a new tab; a person added and deleted; the panel's values and
  the room survive a reload; the copy button copies valid JSON.
- `compose.spec.mjs`: the compose tab swaps the room for the walls and back; opened and closed ten times it leaves
  one composer; a picture hung there is saved on leaving the tab, and the tab reopens after a reload; the arrows and
  the stepper move it to the next room; the zones list's compose button opens it; composer.html on its own opens
  the wall asked for, follows the room in its URL and copies its JSON.

Any error the page throws or logs fails the test it happened in. On a failure, `test-results/` holds a trace:
`npx playwright show-trace test-results/<test>/trace.zip` replays it step by step.

Not covered: how things look (no screenshot comparisons: fonts and GPUs differ), the panel's styling, every slider.
