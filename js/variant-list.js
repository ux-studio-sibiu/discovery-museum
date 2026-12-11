/* The composer's list of variants: a row each, the edited one picked. A row's name edits it, and dragged up or down
   reorders it (a press that moves a few px; a plain click still edits). A click on the picked row's name renames it
   (Enter or leaving the field keeps it, Esc doesn't; emptied, the row gets back its own name). After the name, two row checks (the design
   system's): "ignore" (left off the main page's palette) and "the initial state"; then duplicate, and the trashcan, which deletes on a
   second click. The initial state is always the first row: it doesn't move, nothing goes above it, and it has no
   palette box (it is no brush: it is only ever shown first).

   createVariantList({ list, signal, state, on }) -> { show() }
     list     the .variant-list element
     signal   an AbortSignal: the window listeners go with it
     state()  { count, picked, initial, out, names }: how many, the edited one (or -1), the initial state (or -1), the
              set of those left off the palette (row numbers, from 0), and each row's name
     on       what a row asks for: pick(v), rename(v, name), duplicate(v), initial(v, on) (on: it is the initial state now, so the
              click takes it off), out(v, isOut) (isOut: it is left out now), remove(v), move(from, to) */

import { armTwice } from './helpers.js';

export function createVariantList({ list, signal, state, on }) {
  const arm = armTwice(() => show()); // a row's trashcan deletes on the second click

  function button(cls, mark, title, label, click) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    if (mark) b.dataset.mark = mark;
    b.title = title;
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', click);
    return b;
  }

  function show() {
    const { count, picked, initial, out, names } = state();
    list.replaceChildren();
    for (let v = 0; v < count; v++) {
      const n = names[v];
      const row = document.createElement('div');
      row.className = 'zone-row' + (picked === v ? ' is-selected' : '') + (arm.armed === v ? ' is-armed' : '');
      row.setAttribute('role', 'listitem');
      // hover titles: four words at most
      const load = button('row-load', null, picked === v ? 'Click to rename' : initial === 0 && v === 0 ? 'Edit its walls' : 'Edit, drag to reorder', null, () => (picked === v ? editName(load, v, n) : on.pick(v)));
      load.textContent = arm.armed === v ? 'click again to delete' : n;
      load.addEventListener('pointerdown', e => startDrag(e, v));
      // the initial state: this row moved to the top (a second click takes it off)
      const isInitial = initial === v;
      const check = button('iconbtn row-tool row-check start-mark', 'check', isInitial ? 'Initial state' : 'Make initial state', `${n} as the initial state`, () => on.initial(v, isInitial));
      check.setAttribute('aria-pressed', String(isInitial));
      // ignored: left off the main page's palette (no brush for it), checked when it is
      const isOut = out.has(v);
      const pool = button('iconbtn row-tool row-check pool-mark', 'check', 'Ignore', `Ignore ${n}`, () => on.out(v, isOut));
      pool.setAttribute('aria-pressed', String(isOut));
      pool.hidden = isInitial;
      const dup = button('iconbtn row-tool', 'copy', 'Duplicate', `Duplicate ${n}`, () => on.duplicate(v));
      row.append(load, pool, check, dup);
      if (count > 1) row.append(button('iconbtn row-action', 'trash', 'Delete (click twice)', `Delete ${n}`, () => arm.press(v, () => on.remove(v))));
      list.append(row);
    }
  }

  // the picked row's name as a field, in its place
  function editName(load, v, name) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'row-name';
    input.value = name;
    input.spellcheck = false;
    input.setAttribute('aria-label', `Rename ${name}`);
    load.replaceWith(input);
    input.focus();
    input.select();
    let done = false;
    // a press anywhere else ends it too, kept: the stage's presses take no focus (they prevent it), so no blur comes
    const outside = e => { if (e.target !== input) finish(true); };
    window.addEventListener('pointerdown', outside, { capture: true, signal });
    const finish = keep => {
      if (done) return;
      done = true;
      window.removeEventListener('pointerdown', outside, { capture: true });
      if (keep && input.value.trim() !== name) on.rename(v, input.value.trim()); else show();
    };
    input.addEventListener('keydown', e => {
      e.stopPropagation(); // the composer's keys (Delete, the arrows) are the field's while it is open
      if (e.key === 'Enter') finish(true);
      else if (e.key === 'Escape') finish(false);
    });
    input.addEventListener('blur', () => finish(true));
  }

  // dragging a row by its name
  let drag = null;
  function startDrag(e, v) {
    const { count, initial } = state();
    if (e.button !== 0 || count < 2 || (initial === 0 && v === 0)) return;
    drag = { v, y: e.clientY, moved: false, to: v, id: e.pointerId };
  }
  window.addEventListener('pointermove', e => {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    if (!d.moved && Math.abs(e.clientY - d.y) < 5) return;
    d.moved = true;
    list.classList.add('is-sorting');
    const rows = [...list.children];
    // the place under the pointer: past a row's middle, after it
    let to = rows.findIndex(r => { const b = r.getBoundingClientRect(); return e.clientY < b.top + b.height / 2; });
    if (to < 0) to = rows.length - 1;
    else if (to > d.v) to--; // counted without the dragged row itself
    if (state().initial === 0) to = Math.max(1, to);
    d.to = to;
    rows.forEach((r, i) => r.classList.toggle('is-dragged', i === d.v));
    rows.forEach(r => r.classList.remove('is-drop-above', 'is-drop-below'));
    if (to !== d.v) rows[to].classList.add(to < d.v ? 'is-drop-above' : 'is-drop-below');
  }, { signal });
  window.addEventListener('pointerup', e => {
    const d = drag;
    if (!d || e.pointerId !== d.id) return;
    drag = null;
    list.classList.remove('is-sorting');
    if (!d.moved) return;
    // the click that ends the drag doesn't edit the row
    const swallow = ev => ev.stopPropagation();
    window.addEventListener('click', swallow, { capture: true, once: true });
    setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 0); // no click came (let go elsewhere)
    if (d.to === d.v) { show(); return; }
    on.move(d.v, d.to);
  }, { signal });

  return { show };
}
