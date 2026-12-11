# discovery-museum notes

## Tests: only when something likely broke, and only the batch that covers it

There are unit/data tests (`node --test`, under a second) and UI tests in a real browser (Playwright, about 20
seconds). See `tests/README.md` for what each covers.

**Do not run them by default.** Run a batch only when the changes made since the tests last ran are likely to have
broken something it covers, and run only that batch, never the whole suite out of habit. Styling, copy, markup and
single-control tweaks get no tests, as the workspace's fast-iteration rule says.

| Batch | Command | Run after changes to |
|---|---|---|
| data | `node --test tests/data.test.mjs` | `rooms/*.json` defaults (an "update defaults" paste), the art lists in `catalog.js`, a new kind of item `src` |
| logic | `node --test tests/logic.test.mjs tests/eye-level.test.mjs` | `variants.js`, `helpers.js`, the plane maths (`homography.js`, `plane-view.js`, `warp.js`), picture geometry in `compose.js`, `eye-level.js` |
| storage | `node --test tests/storage.test.mjs` | saving and loading in `catalog.js` (`loadMerged`, `storeRoom`, `mergedNow`, `tidyUploads`), migrations |
| ui-main | `npx playwright test tests/ui/main.spec.mjs --workers=2` | `main.js` flows (rooms, brush and undo, zones list, people list, panel persistence, copy JSON) and the `index.html` they click |
| ui-compose | `npx playwright test tests/ui/compose.spec.mjs --workers=1` | `composer-app.js`, `composer-markup.js`, `composer-preview.js`, `drop-down.js`, the compose tab's mounting, `composer.html` |

`npm test` and `npm run test:ui` still run everything; keep them for a refactor that moves code between files.

Notes:
- The data batch also checks that `rooms/*.json` are laid out as the copy buttons write them: write those files
  through `jsonText` (`js/helpers.js`), never by hand.
- With many workers the UI tests can time out under load (flaky, not broken). Use few workers, and rerun a failure on
  its own before believing it.

When a feature like that is added, add a test for it in the matching file, in the same light style.
