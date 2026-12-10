// Keeps a panel's control values for the tab: every change goes to sessionStorage, one record per page, so a refresh
// keeps it; closing the tab clears it, and a new visit opens with the HTML defaults. Generic: it reads every named
// range, colour, checkbox, radio, text field and textarea in the panel, so a new control is remembered without touching this file.
// Each record carries the HTML defaults it was made under, control by control: a control whose default changed opens
// with its new default, the others keep their values. A control taken off the page keeps its value in the record,
// so it comes back with it if the control returns.

const tabKey = `discovery-museum:ui:${location.pathname}`;
// the saved look a save button once kept (gone): its record is cleared on load, nothing reads it
const oldSavedKey = `discovery-museum:ui-saved:${location.pathname}`;

function controls(panel) {
  return [...panel.querySelectorAll('input[name], textarea[name]')].filter(input => ['range', 'color', 'checkbox', 'radio', 'text', 'textarea'].includes(input.type));
}

function read(panel) {
  const state = {};
  for (const input of controls(panel)) {
    if (['range', 'color', 'text', 'textarea'].includes(input.type)) state[input.name] = input.value;
    else if (input.type === 'checkbox') state[input.name] = input.checked;
    else if (input.checked) state[input.name] = input.value;
  }
  return state;
}

// the panel's HTML defaults, by name (a radio group's as a list, one per choice): what a record was made under
function defaultsOf(panel) {
  const out = {};
  for (const input of controls(panel)) (out[input.name] ||= []).push(['range', 'color', 'text', 'textarea'].includes(input.type) ? input.defaultValue : input.defaultChecked);
  return out;
}
// a record's defaults by name; older records kept them as one string of [name, default] pairs
function defaultsIn(record) {
  let d = record?.defaults;
  if (typeof d === 'string') {
    try { d = JSON.parse(d).reduce((out, [name, v]) => ((out[name] ||= []).push(v), out), {}); } catch { d = null; }
  }
  return d && typeof d === 'object' ? d : {};
}
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

let kept = { defaults: {}, values: {} }; // the record as last read or written, controls no longer on the page included

// the values to put back: each control's, where it was kept under the default it has now
function load(storage, key, panel) {
  try {
    const record = JSON.parse(storage.getItem(key));
    if (!record) return null;
    kept = { defaults: defaultsIn(record), values: record.values ?? {} };
    const now = defaultsOf(panel), out = {};
    for (const name of Object.keys(now)) if (name in kept.values && same(kept.defaults[name], now[name])) out[name] = kept.values[name];
    return out;
  } catch { return null; }
}

// the panel's values over the record: a control missing from the page keeps its value and default there
function store(storage, key, panel) {
  kept = { defaults: { ...kept.defaults, ...defaultsOf(panel) }, values: { ...kept.values, ...read(panel) } };
  try { storage.setItem(key, JSON.stringify(kept)); return true; } catch { return false; }
}

// Set controls to new values, firing the same events a person would, so the page's own handlers apply them.
// valueOf(input) gives the value to set, or undefined to leave that control alone.
function apply(panel, valueOf) {
  for (const input of controls(panel)) {
    const value = valueOf(input);
    if (value === undefined) continue;
    if (['range', 'color', 'text', 'textarea'].includes(input.type)) {
      if (input.value === value) continue;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    } else if (input.type === 'checkbox') {
      if (input.checked === value) continue;
      input.checked = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } else if (input.value === value && !input.checked) {
      input.checked = true;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }
}

// Put the remembered values back. Call it after the handlers are bound. fresh: names that open with their HTML
// default this time (the record is rewritten at once, so a reload after it keeps that).
export function restoreUi(panel, { fresh = [] } = {}) {
  try { localStorage.removeItem(oldSavedKey); } catch {}
  const state = load(sessionStorage, tabKey, panel);
  if (state) apply(panel, input => (fresh.includes(input.name) ? undefined : state[input.name]));

  const keep = () => store(sessionStorage, tabKey, panel);
  if (fresh.length) keep();
  panel.addEventListener('input', keep);
  panel.addEventListener('change', keep);
}

