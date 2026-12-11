// The composer's drop-downs (composer-app.js): a popover placed under its button, and the dials dropped down that way.

// Every drop-down (a popover: the textures, the pictures, the colour, the dials) under its button: its left edge on
// the button's (end: its right edge on the button's), above the button when there is no room below, then moved as
// far as it takes to stay in the window. In the top layer, so the panel's scroll can't clip it. Placed once it is
// open (closed, it has no size), then onOpen. The button is drawn pressed while it is open.
export function dropDown(pop, button, { end = false, onOpen } = {}) {
  pop.addEventListener('toggle', e => {
    const open = e.newState === 'open';
    button.classList.toggle('is-open', open);
    button.setAttribute('aria-expanded', open);
    if (!open) return;
    const box = button.getBoundingClientRect(), w = pop.offsetWidth, h = pop.offsetHeight;
    const left = end ? box.right - w : box.left;
    const top = box.bottom + 4 + h > innerHeight - 8 ? box.top - 4 - h : box.bottom + 4;
    pop.style.left = `${Math.max(8, Math.min(left, innerWidth - w - 8))}px`;
    pop.style.top = `${Math.max(8, Math.min(top, innerHeight - h - 8))}px`;
    onOpen?.();
  });
  pop.addEventListener('keydown', e => e.stopPropagation()); // its keys stay its own (Esc closes it), not the wall's
}

// A dial (the shadow's, the thickness's): a knob in a ring, its angle round the ring a direction (clockwise from up, Shift
// snaps to 15 degrees), its distance from the middle an amount, 0 to 1. Drops down under its cog, its right edge on the
// cog's; the knob placed once it is open (before, the dial has no size to place it by).
// read() -> { dir, amount }; write(dir, amount) sets them; label(dir, amount) -> [direction, amount] as text; paint(pop, dx, dy,
// amount) draws the dial's own preview; commit() on letting go (one undo step).
const KNOB_INSET = 4; // the knob's reach stops this far inside the ring
export function makeDial(pop, cog, { read, write, label, paint, commit }) {
  const dial = pop.querySelector('.dial');
  const show = () => {
    const { dir, amount } = read();
    const a = (dir * Math.PI) / 180, r = dial.clientWidth / 2 - KNOB_INSET;
    const dx = Math.sin(a), dy = -Math.cos(a);
    pop.querySelector('.dial-knob').style.transform = `translate(${dx * r * amount}px, ${dy * r * amount}px)`;
    paint(pop, dx, dy, amount);
    const [d, s] = label(dir, amount);
    pop.querySelector('.dial-dir').textContent = d;
    pop.querySelector('.dial-strength').textContent = s;
  };
  const to = e => {
    const box = dial.getBoundingClientRect();
    const x = e.clientX - (box.left + box.width / 2), y = e.clientY - (box.top + box.height / 2);
    let dir = ((Math.atan2(x, -y) * 180) / Math.PI + 360) % 360;
    if (e.shiftKey) dir = (Math.round(dir / 15) * 15) % 360;
    write(Math.round(dir), Math.min(1, Math.hypot(x, y) / (box.width / 2 - KNOB_INSET)));
    show();
  };
  dial.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    dial.setPointerCapture(e.pointerId);
    to(e);
  });
  dial.addEventListener('pointermove', e => { if (dial.hasPointerCapture(e.pointerId)) to(e); });
  dial.addEventListener('pointerup', commit); // one undo step
  dropDown(pop, cog, { end: true, onOpen: show });
  return { dial, show };
}
