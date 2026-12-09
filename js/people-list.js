import { shapeSrc } from './people.js';

// The room's people as a list in the panel, in order: a row each with its silhouette and the share of the walls
// painted that lets it in. A click picks it; dragging a row's thumbnail moves it up or down; the trash takes it out.
// list: the panel's .people-list (its .people-add box kept as the last row); people: the room's people (people.js);
// step(): the share of the walls between two people coming in; shuffleFrom: the share after which they come at
// random; onPick(person or null): a row clicked; onSorted(): a drag let go, the order maybe new.
export function createPeopleList({ list, people, step, shuffleFrom, onPick, onSorted }) {
  const add = list.querySelector('.people-add');
  let sorting = null; // a row being dragged: { at, id }
  let press = null; // a press on a thumbnail, not yet a drag: { i, id, y }

  function render() {
    list.replaceChildren();
    people.list.forEach((person, i) => {
      const row = document.createElement('div');
      row.className = 'zone-row' + (person === people.picked ? ' is-selected' : '') + (sorting?.at === i ? ' is-dragged' : '');
      row.setAttribute('role', 'listitem');
      const load = document.createElement('button');
      load.type = 'button';
      load.className = 'row-load';
      load.title = `Pick person ${i + 1}`;
      // its silhouette in a tile the size of the + box's, then when it comes in. The tile is the handle: dragged up or
      // down it moves the row, a click picks the person as anywhere else on the row
      const thumb = document.createElement('span');
      thumb.className = 'row-thumb';
      thumb.title = 'Drag up or down to change the order';
      thumb.addEventListener('pointerdown', e => { if (e.button === 0) press = { i, id: e.pointerId, y: e.clientY }; });
      const img = document.createElement('img');
      img.src = shapeSrc(person.shape);
      img.alt = '';
      thumb.append(img);
      const when = document.createElement('span');
      when.className = 'when';
      const at = Math.round((i + 1) * step() * 100);
      when.textContent = at <= shuffleFrom * 100 ? `at ${at}% painted` : `after ${shuffleFrom * 100}%: at random`;
      load.append(thumb, when);
      load.addEventListener('click', () => onPick(person === people.picked ? null : person));
      const trash = document.createElement('button');
      trash.type = 'button';
      trash.className = 'iconbtn row-action';
      trash.dataset.mark = 'trash';
      trash.title = `Take person ${i + 1} out of the room`;
      trash.setAttribute('aria-label', `Remove person ${i + 1}`);
      trash.addEventListener('click', () => people.remove(person));
      row.append(load, trash);
      list.append(row);
    });
    list.append(add);
  }

  // once the press on a thumbnail moves a few pixels, the row moves to whichever row the pointer is over, live
  addEventListener('pointermove', e => {
    if (!press || e.pointerId !== press.id || Math.abs(e.clientY - press.y) < 4) return;
    const { i } = press;
    press = null;
    sorting = { at: i, id: e.pointerId };
    list.classList.add('is-sorting');
    list.setPointerCapture(e.pointerId);
    render();
    sortTo(e); // the move that started it may already be over another row
  });
  addEventListener('pointerup', () => { press = null; });
  addEventListener('pointercancel', () => { press = null; });
  function sortTo(e) {
    if (!sorting || e.pointerId !== sorting.id) return;
    const rows = [...list.querySelectorAll('.zone-row')];
    const to = rows.findIndex(r => { const b = r.getBoundingClientRect(); return e.clientY >= b.top && e.clientY < b.bottom; });
    const top = rows[0]?.getBoundingClientRect().top ?? 0;
    const target = to >= 0 ? to : e.clientY < top ? 0 : rows.length - 1;
    if (target === sorting.at) return;
    const from = sorting.at;
    sorting.at = target;
    people.move(from, target); // the page renders the list again (people's onChange)
  }
  list.addEventListener('pointermove', sortTo);
  const endSort = e => {
    if (!sorting || e.pointerId !== sorting.id) return;
    sorting = null;
    list.classList.remove('is-sorting');
    if (list.hasPointerCapture(e.pointerId)) list.releasePointerCapture(e.pointerId);
    render();
    onSorted();
  };
  list.addEventListener('pointerup', endSort);
  list.addEventListener('pointercancel', endSort);

  return { render };
}
