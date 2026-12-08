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

// text saved as a file (the panels' download buttons: zones.json, people.json, compositions.json), the button
// flashing as it is done
export function downloadText(name, text, button) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  if (!button) return;
  button.classList.add('is-saved');
  setTimeout(() => button.classList.remove('is-saved'), 900);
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
