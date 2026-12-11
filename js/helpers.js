/* Small helpers shared by the main page (main.js, people.js) and the composer (composer.js). */

// a share of the photo (u, v, a height) to 4 places: well under a pixel, and short in the saved JSON
export const round4 = n => Math.round(n * 10000) / 10000;

// A warning that passes, on the stage's badge: shown for a moment (longer for longer text), then faded out. No
// standing label.   const say = createSay(badge);  say('text')
export function createSay(badge) {
  let timer = 0;
  return text => {
    badge.textContent = text;
    badge.classList.add('is-shown');
    clearTimeout(timer);
    timer = setTimeout(() => badge.classList.remove('is-shown'), 1800 + text.length * 40);
  };
}

// JSON as the shipped rooms/*.json are laid out: two spaces, each [x, y] pair on one line, a newline at the end
export const jsonText = o => JSON.stringify(o, null, 2).replace(/\[\s+(-?[\d.e-]+),\s+(-?[\d.e-]+)\s+\]/g, '[$1, $2]') + '\n';

// Undo / redo by snapshots: begin() before an edit (the state as it was, unless an edit is already under way; begin(true)
// takes it again), commit() after it (a step kept only if something changed, up to `limit`; true if one was).
// snapshot() -> the state as a string; restore(string) puts one back. steps ({ past, future }) can be swapped, for
// an editor that keeps a history per thing edited; reset() starts a new one; busy: an edit under way.
//   const edits = createUndo({ snapshot, restore });  edits.begin(); ...change...; edits.commit();  edits.undo()
export function createUndo({ snapshot, restore, limit = 100 }) {
  let steps = { past: [], future: [] }, pending = null;
  const move = (from, to) => { if (!from.length) return false; to.push(snapshot()); restore(from.pop()); return true; };
  return {
    get steps() { return steps; },
    set steps(s) { steps = s; },
    get busy() { return pending !== null; },
    get canUndo() { return steps.past.length > 0; },
    get canRedo() { return steps.future.length > 0; },
    begin(again = false) { if (again || pending === null) pending = snapshot(); },
    commit() {
      const changed = pending !== null && pending !== snapshot();
      if (changed) {
        steps.past.push(pending);
        if (steps.past.length > limit) steps.past.shift();
        steps.future = [];
      }
      pending = null;
      return changed;
    },
    undo: () => move(steps.past, steps.future),
    redo: () => move(steps.future, steps.past),
    reset() { steps = { past: [], future: [] }; },
  };
}

// A list's trashcan that deletes on the second click: the first arms that row (redraw shows it armed), the second,
// within `ms`, does it; otherwise it disarms by itself.
//   const arm = armTwice(redraw);  arm.armed -> the armed row, or -1;  arm.press(i, remove) on the trashcan's click
export function armTwice(redraw, ms = 2500) {
  let armed = -1, timer = 0;
  return {
    get armed() { return armed; },
    press(i, act) {
      clearTimeout(timer);
      if (armed === i) { armed = -1; act(); return; }
      armed = i;
      redraw();
      timer = setTimeout(() => { armed = -1; redraw(); }, ms);
    },
  };
}

// A control kept for the tab (sessionStorage under key): a checkbox's tick, or a field's or select's value (a select
// only to one of its options, so call it once they are in). Read back now, written on each change; a page that can't
// store just keeps the default. Its own change handler does the rest.   keepForTab(input, 'page:what')
export function keepForTab(input, key) {
  const check = input.type === 'checkbox';
  try {
    const kept = sessionStorage.getItem(key);
    if (kept !== null) {
      if (check) input.checked = kept === '1';
      else if (input.tagName !== 'SELECT' || [...input.options].some(o => o.value === kept)) input.value = kept;
    }
  } catch {}
  input.addEventListener('change', () => {
    try { sessionStorage.setItem(key, check ? (input.checked ? '1' : '0') : input.value); } catch {}
  });
}
