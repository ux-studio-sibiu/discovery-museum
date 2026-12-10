# discovery-museum notes

## Tests: only for larger changes

There are unit/data tests (`npm test`, under a second) and UI tests in a real browser (`npm run test:ui`, about 20
seconds). See `tests/README.md` for what each covers.

**Do not run them on every change.** Small edits (styling, copy, a tweak to one control, a label) are made and left,
as the workspace's fast-iteration rule says. Run them only after a larger change where something else could break
unseen:

- `npm test`: after changing the saved formats, the migrations, the plane maths or picture geometry, or new defaults
  pasted into `rooms/`
- `npm run test:ui` (or one file: `npx playwright test compose`): after a larger change to how a page works
  (painting and undo, the tabs, the composer, saving and loading, room stepping) or a refactor moving code between files

When a feature like that is added, add a test for it in the matching file, in the same light style.
