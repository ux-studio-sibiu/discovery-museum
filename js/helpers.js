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
