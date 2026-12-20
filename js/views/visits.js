// מסך כל הביקורים: סינון לפי תאריכים, בעלות, רכזת, יישוב, סטטוס וחיפוש בתוכן + ייצוא לאקסל לפי הסינון.
import * as store from '../store.js';
import { state } from '../store.js';
import { esc, fmtDate, todayISO, addMonths, schoolYear, toast } from '../util.js';
import { VISIT_TEXT_FIELDS } from '../model.js';
import { renderFacets, matchFacets, emptyFacetState, activeFacetCount, toggleFacet, clearFacets, tokensOf, textMatch } from '../filters.js';
import { exportVisits } from '../export.js';

const vf = {
  q: '', preset: 'all', from: '', to: '', status: 'all', showFilters: false,
  facets: emptyFacetState(['ownerName', 'coordName', 'city', 'level']),
};

const PRESETS = [
  { key: 'all', label: 'הכל' },
  { key: 'month', label: 'החודש' },
  { key: '3m', label: '3 חודשים אחרונים' },
  { key: 'year', label: 'שנת הלימודים' },
  { key: 'custom', label: 'טווח תאריכים…' },
];

function applyPreset(key) {
  vf.preset = key;
  const today = todayISO();
  if (key === 'all') { vf.from = ''; vf.to = ''; }
  else if (key === 'month') { vf.from = today.slice(0, 8) + '01'; vf.to = ''; }
  else if (key === '3m') { vf.from = addMonths(today, -3); vf.to = ''; }
  else if (key === 'year') { const y = schoolYear(); vf.from = y.from; vf.to = y.to; }
}

export function mountVisits(root) {
  let filtered = [];
  root.innerHTML = `
  <div class="page">
    <div class="page-head"><h2>ביקורים</h2><button type="button" class="btn primary" data-act="export" id="v-export">ייצוא לאקסל</button></div>
    <div class="card filters-card">
      <input type="search" class="search" id="v-q" placeholder="חיפוש: שם גן, גננת, או מילה מתוך תוכן הביקור…" autocomplete="off">
      <div class="chips" id="v-presets"></div>
      <div class="form-grid three" id="v-range">
        <label class="fld"><span>מתאריך</span><input type="date" id="v-from"></label>
        <label class="fld"><span>עד תאריך</span><input type="date" id="v-to"></label>
      </div>
      <div class="tools-row">
        <button type="button" class="btn small" data-act="toggle-filters" id="v-filter-btn"></button>
        <select id="v-status" class="small" aria-label="סטטוס">
          <option value="all">כל הסטטוסים</option><option value="done">הושלמו</option><option value="draft">טיוטות</option>
        </select>
      </div>
      <div class="facets" id="v-facets" hidden></div>
    </div>
    <div class="list-summary"><span id="v-count"></span></div>
    <div id="v-results"></div>
  </div>`;
  const $ = (s) => root.querySelector(s);
  $('#v-q').value = vf.q;
  $('#v-status').value = vf.status;

  function compute() {
    const tokens = tokensOf(vf.q);
    return [...state.visits.values()].filter((v) => {
      if (vf.status !== 'all' && v.status !== vf.status) return false;
      if (vf.from && (v.date || '') < vf.from) return false;
      if (vf.to && (v.date || '') > vf.to) return false;
      const g = state.gardens.get(v.gardenId) || {};
      if (!matchFacets(g, vf.facets)) return false;
      return textMatch([g.name, g.code, g.city, g.ownerName, v.teacherName, ...VISIT_TEXT_FIELDS.map((f) => v[f.key])], tokens);
    }).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  }

  function render() {
    $('#v-presets').innerHTML = PRESETS.map((p) =>
      `<button type="button" class="chip ${vf.preset === p.key ? 'on' : ''}" data-preset="${p.key}">${p.label}</button>`).join('');
    $('#v-range').hidden = vf.preset === 'all';
    $('#v-from').value = vf.from;
    $('#v-to').value = vf.to;

    const nf = activeFacetCount(vf.facets);
    $('#v-filter-btn').innerHTML = `סינון לפי בעלות / רכזת / יישוב${nf ? ` <span class="badge-count">${nf}</span>` : ''}`;
    $('#v-facets').hidden = !vf.showFilters;
    if (vf.showFilters) {
      $('#v-facets').innerHTML = renderFacets([...state.gardens.values()], vf.facets) +
        (nf ? '<button type="button" class="link small" data-act="clear-filters">ניקוי הסינון</button>' : '');
    }

    filtered = compute();
    const total = state.visits.size;
    $('#v-count').textContent = filtered.length === total ? `${total} ביקורים` : `${filtered.length} מתוך ${total} ביקורים`;
    $('#v-export').textContent = `ייצוא לאקסל (${filtered.length})`;

    const res = $('#v-results');
    if (!filtered.length) {
      res.innerHTML = `<div class="empty"><p>${total ? 'אין ביקורים שמתאימים לסינון.' : 'עדיין לא נרשמו ביקורים. ביקור חדש מתחילים ממסך הגן.'}</p></div>`;
      return;
    }
    res.innerHTML = `<table class="tbl"><thead><tr>
        <th>תאריך</th><th>גן</th><th>יישוב</th><th>גננת</th><th>ילדים</th><th>התרשמות</th><th></th></tr></thead>
      <tbody>${filtered.map((v) => {
        const g = state.gardens.get(v.gardenId) || {};
        const photos = store.visitPhotos(v.id).length;
        return `<tr data-href="#/visit/${v.id}">
          <td class="nowrap">${fmtDate(v.date)}</td>
          <td><b>${esc(g.name || '')}</b></td>
          <td>${esc(g.city || '')}</td>
          <td>${esc(v.teacherName || '')}</td>
          <td>${esc(v.childrenCount ?? '')}</td>
          <td class="snip">${esc((v.impression || v.goals || '').slice(0, 140))}</td>
          <td class="nowrap">${v.status === 'draft' ? '<span class="badge warn">טיוטה</span> ' : ''}${photos ? '📷 ' + photos : ''}</td>
        </tr>`;
      }).join('')}</tbody></table>`;
  }

  function exportLabel() {
    let label = PRESETS.find((p) => p.key === vf.preset)?.label || 'ביקורים';
    if (vf.preset === 'custom' || vf.from || vf.to) label = `${vf.from ? fmtDate(vf.from, '.') : ''}-${vf.to ? fmtDate(vf.to, '.') : 'היום'}`;
    if (vf.q || activeFacetCount(vf.facets) || vf.status !== 'all') label += ' (מסונן)';
    return label;
  }

  $('#v-q').addEventListener('input', (e) => { vf.q = e.target.value; render(); });
  $('#v-status').addEventListener('change', (e) => { vf.status = e.target.value; render(); });
  $('#v-from').addEventListener('change', (e) => { vf.from = e.target.value; vf.preset = 'custom'; render(); });
  $('#v-to').addEventListener('change', (e) => { vf.to = e.target.value; vf.preset = 'custom'; render(); });

  root.addEventListener('click', async (e) => {
    const t = e.target;
    const pr = t.closest('[data-preset]');
    if (pr) { applyPreset(pr.dataset.preset); render(); return; }
    const fc = t.closest('[data-facet]');
    if (fc) { toggleFacet(vf.facets, fc.dataset.facet, fc.dataset.value); render(); return; }
    const row = t.closest('tr[data-href]');
    if (row) { location.hash = row.dataset.href; return; }
    const act = t.closest('[data-act]')?.dataset.act;
    if (act === 'toggle-filters') { vf.showFilters = !vf.showFilters; render(); }
    else if (act === 'clear-filters') { clearFacets(vf.facets); render(); }
    else if (act === 'export') {
      if (!filtered.length) { toast('אין ביקורים לייצוא'); return; }
      await exportVisits(filtered, exportLabel());
    }
  });

  render();
  return { update: render };
}
