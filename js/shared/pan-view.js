// Moving a view by dragging, as both pages do it: Space held (or the middle button, or wherever the page says) turns
// a drag into moving the view. The page keeps its own view (an offset it reads and writes) and its own cursor.

// Space held down, not while typing (nor, where skip says so, on a focused button, which Space presses). when: only
// then is it taken (the main page: while drawing zones). onChange(held) says when it starts and stops. signal: an
// AbortSignal that takes its listeners away (the composer, mounted and taken away again).
export function holdSpace({ when = () => true, skip = 'input[type="text"], textarea, [contenteditable="true"]', onChange = () => {}, signal } = {}) {
  let held = false;
  const set = on => { if (held !== on) { held = on; onChange(on); } };
  addEventListener('keydown', e => {
    if (e.code !== 'Space' || !when() || e.target.closest?.(skip)) return;
    e.preventDefault(); // no page scroll, and no button pressed by it
    set(true);
  }, { capture: true, signal });
  addEventListener('keyup', e => {
    if (e.code !== 'Space' || !held) return;
    e.preventDefault(); // a focused button would take the Space as a click on its way up
    set(false);
  }, { capture: true, signal });
  addEventListener('blur', () => set(false), { signal });
  return () => held;
}

// A drag that moves the view: start(e) from a pointerdown, then move(e) and end(e) from the stage's pointermove and
// pointerup (each true when it was the pan's, so the page does nothing else with it). get() and set([x, y]) read
// and write the view's offset in css px; onChange(panning) for the cursor.
export function panDrag(stage, { get, set, onChange = () => {} }) {
  let drag = null; // { id, from: [x, y], at: the offset it started at }
  const stop = e => {
    drag = null;
    if (e && stage.hasPointerCapture(e.pointerId)) stage.releasePointerCapture(e.pointerId);
    onChange(false);
  };
  return {
    get active() { return !!drag; },
    start(e) {
      e.preventDefault();
      drag = { id: e.pointerId, from: [e.clientX, e.clientY], at: [...get()] };
      try { stage.setPointerCapture(e.pointerId); } catch {} // the drag still follows without it
      onChange(true);
    },
    move(e) {
      if (!drag || e.pointerId !== drag.id) return false;
      set([drag.at[0] + e.clientX - drag.from[0], drag.at[1] + e.clientY - drag.from[1]]);
      return true;
    },
    end(e) {
      if (!drag || e.pointerId !== drag.id) return false;
      stop(e);
      return true;
    },
    cancel() { if (drag) stop(null); },
  };
}
