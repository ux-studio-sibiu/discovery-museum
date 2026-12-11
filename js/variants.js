// A wall's variants, as compositions.json keeps them (one per zone): the first is the composition itself, the rest
// in its variants list. initial: the row the main page always starts with (from 0); skip: the rows left out of its
// random pool. The composer writes this (packVariants), the main page reads it.

// variant v of a zone's stored composition (0: the composition itself, without the list), or null
export function variantOf(stored, v) {
  if (!stored) return null;
  if (v === 0) { const { variants, initial, skip, ...first } = stored; return first; }
  return stored.variants?.[v - 1] ?? null;
}

// The brushes (the main page's palette dots, the composer's row icons): the rows that are neither the initial state
// nor left out of the pool, in the composer's order, at most `max` of them. Rows past that stay unused.
export function brushesOf(rows, initial, skip, max = 4) {
  const out = [], skipped = new Set(skip);
  for (let v = 0; v < rows && out.length < max; v++) if (v !== initial && !skipped.has(v)) out.push(v);
  return out;
}

// the variants that hold something (pictures, or a background): the only ones the main page shows. The composer
// keeps a row for every wall, so a wall may have empty ones; shown, those would leave the wall bare.
export const filledOf = stored => (stored ? [stored, ...(stored.variants ?? [])].flatMap((v, i) => (v?.items?.length || v?.background ? [i] : [])) : []);

// the random pool: the filled variants not skipped. All of them skipped, the filled ones still are, so a wall with
// something composed never shows bare.
export function poolOf(stored) {
  const filled = filledOf(stored), skip = stored?.skip ?? [];
  const pool = filled.filter(v => !skip.includes(v));
  return pool.length ? pool : filled;
}

// the initial state, if there is one it can show (it holds something), else -1
export function initialOf(stored) {
  const v = stored?.initial;
  return Number.isInteger(v) && filledOf(stored).includes(v) ? v : -1;
}

// a zone's rows (its compositions, in order) as stored: the first with the rest as its variants, and the room's
// initial row and skipped rows where they fall within them
export function packVariants(rows, initial, skip) {
  const clean = ({ variants: _, initial: __, skip: ___, ...c }) => c;
  const out = rows.length > 1 ? { ...clean(rows[0]), variants: rows.slice(1).map(clean) } : clean(rows[0]);
  if (initial >= 0 && initial < rows.length) out.initial = initial;
  const left = [...skip].filter(v => v < rows.length).sort((a, b) => a - b);
  if (left.length) out.skip = left;
  return out;
}
