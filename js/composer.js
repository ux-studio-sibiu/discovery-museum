// composer.html: the wall composer on a page of its own (composer-app.js), as composer.html?room=<name>&zone=<id>
// &variant=<n>, the main page's compose tab's twin for a window of its own. The URL follows the wall edited; another
// room is another page.
import { mountComposer } from './composer-app.js';
import { bindCopyButton } from './shared/copy-button.js';

const params = new URLSearchParams(location.search);
const panel = document.getElementById('panel');
const composer = mountComposer({
  host: document.querySelector('.composer-host'),
  panelBody: panel.querySelector('.pbody'),
  panel,
  room: params.get('room'),
  zone: params.get('zone'),
  variant: params.get('variant'),
  onRoom: name => {
    const url = new URL(location.href);
    url.searchParams.set('room', name);
    url.searchParams.delete('zone');
    url.searchParams.delete('variant');
    location.href = url;
  },
  onShow: ({ room, zone, number, variant, variants }) => {
    const url = new URL(location.href);
    url.searchParams.set('zone', zone);
    if (variant) url.searchParams.set('variant', variant + 1); else url.searchParams.delete('variant');
    history.replaceState(null, '', url);
    document.title = `Wall Composer: room ${room}, zone ${number}${variants > 1 ? `, variant ${variant + 1}` : ''}`;
  },
});
// the titlebar: the room stepper, and the copy button (every wall's composition, as compositions.json)
document.getElementById('roomPrev').addEventListener('click', () => composer.stepRoom(-1));
document.getElementById('roomNext').addEventListener('click', () => composer.stepRoom(1));
document.querySelector('.room-stepper .room-number').textContent = composer.room ?? '';
bindCopyButton(document.getElementById('copyJson'), () => composer.copyText());
addEventListener('pagehide', () => composer.flush()); // what is waiting kept, as the page goes
