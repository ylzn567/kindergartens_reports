// סינון מרובה (צ'יפים) וחיפוש חופשי – משותף למסך הגנים ולמסך הביקורים.
import { FACETS } from './model.js';
import { esc, norm } from './util.js';

export const emptyFacetState = (keys = FACETS.map((f) => f.key)) =>
  Object.fromEntries(keys.map((k) => [k, new Set()]));

export const activeFacetCount = (st) => Object.values(st).reduce((n, s) => n + s.size, 0);

export function clearFacets(st) { for (const s of Object.values(st)) s.clear(); }

export function matchFacets(g, st) {
  for (const [k, set] of Object.entries(st)) {
    if (set.size && !set.has((g?.[k] || '').trim())) return false;
  }
  return true;
}

export function facetValues(gardens, key) {
  const m = new Map();
  for (const g of gardens) {
    const v = (g[key] || '').trim();
    if (v) m.set(v, (m.get(v) || 0) + 1);
  }
  return [...m].sort((a, b) => a[0].localeCompare(b[0], 'he'));
}

export function renderFacets(gardens, st) {
  const blocks = FACETS.filter((f) => f.key in st).map((f) => {
    const vals = facetValues(gardens, f.key);
    for (const v of st[f.key]) if (!vals.some(([x]) => x === v)) vals.push([v, 0]);
    if (!vals.length) return '';
    return `<div class="facet"><div class="facet-label">${esc(f.label)}</div><div class="chips">${vals
      .map(([v, n]) => `<button type="button" class="chip ${st[f.key].has(v) ? 'on' : ''}" data-facet="${f.key}" data-value="${esc(v)}">${esc(v)} <span class="cnt">${n}</span></button>`)
      .join('')}</div></div>`;
  }).join('');
  return blocks || '<p class="muted small">אפשרויות הסינון יופיעו אחרי שיוזנו לגנים בעלות, רכזת, יישוב או דרגה.</p>';
}

export function toggleFacet(st, key, value) {
  const s = st[key];
  if (!s) return;
  if (s.has(value)) s.delete(value); else s.add(value);
}

export const tokensOf = (q) => norm(q).split(' ').filter(Boolean);

export function textMatch(parts, tokens) {
  if (!tokens.length) return true;
  const hay = norm(parts.filter(Boolean).join(' '));
  return tokens.every((t) => hay.includes(t));
}
