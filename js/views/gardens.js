// מסך הגנים: רשימה עם חיפוש וסינון מרובה + פרטי גן / טופס עריכה (תצוגה מפוצלת בטאבלט).
import * as store from '../store.js';
import { state } from '../store.js';
import { esc, norm, relDays, fmtDate, daysBetween, todayISO, toast, choose, confirmDialog, telHref } from '../util.js';
import { SECTIONS, FORM_ORDER, ALL_GARDEN_FIELDS, SEARCH_FIELDS, AUTOFILL } from '../model.js';
import { renderFacets, matchFacets, emptyFacetState, activeFacetCount, toggleFacet, clearFacets, tokensOf, textMatch } from '../filters.js';
import { exportGardens } from '../export.js';
import { printGarden } from '../print.js';

// מצב הסינון נשמר כל עוד האפליקציה פתוחה
const ui = { q: '', facets: emptyFacetState(), status: 'all', sort: 'name', showFilters: false };

const STATUS_CHIPS = [
  { key: 'all', label: 'הכל' },
  { key: 'overdue', label: 'לא בוקרו זמן רב' },
  { key: 'never', label: 'טרם בוקרו' },
  { key: 'tasks', label: 'עם משימות פתוחות' },
  { key: 'fav', label: '★ מועדפים' },
];

export async function startVisit(g) {
  const draft = store.gardenVisits(g.id).find((v) => v.status === 'draft');
  if (draft) {
    const ans = await choose(`יש טיוטת ביקור בגן הזה מתאריך ${fmtDate(draft.date)}.`, [
      { value: 'continue', label: 'המשך הטיוטה', cls: 'primary' },
      { value: 'new', label: 'ביקור חדש' },
      { value: '', label: 'ביטול' },
    ]);
    if (ans === 'continue') { location.hash = '#/visit/' + draft.id; return; }
    if (ans !== 'new') return;
  }
  const v = await store.save('visits', {
    gardenId: g.id, date: todayISO(), teacherName: g.teacherName || '', childrenCount: '',
    goals: '', natureCorner: '', impression: '', notes: '', status: 'draft',
  });
  location.hash = '#/visit/' + v.id;
}

export function mountGardens(root, params) {
  let p = params;
  let formDirty = false;
  let filtered = [];

  root.innerHTML = `
  <div class="split">
    <section class="pane list-pane">
      <div class="list-tools">
        <div class="search-row">
          <input type="search" class="search" id="g-q" placeholder="חיפוש: שם גן, גננת, כתובת, בעלות, רכזת…" autocomplete="off">
          <a class="btn primary" href="#/garden/new">+ גן</a>
        </div>
        <div class="chips" id="g-status"></div>
        <div class="tools-row">
          <button type="button" class="btn small" data-act="toggle-filters" id="g-filter-btn"></button>
          <select id="g-sort" class="small" aria-label="מיון">
            <option value="name">מיון לפי שם</option>
            <option value="oldest">הכי מזמן לא בוקרו</option>
            <option value="recent">ביקור אחרון</option>
          </select>
        </div>
        <div class="facets" id="g-facets" hidden></div>
        <div class="list-summary"><span id="g-count"></span><button type="button" class="link small" data-act="export">ייצוא הרשימה לאקסל</button></div>
      </div>
      <ul class="garden-list" id="g-list"></ul>
    </section>
    <section class="pane detail-pane" id="g-detail"></section>
  </div>`;

  const $ = (s) => root.querySelector(s);
  const split = $('.split');
  const detail = $('#g-detail');
  $('#g-q').value = ui.q;
  $('#g-sort').value = ui.sort;

  // ---------- רשימה ----------

  function computeList(stats) {
    const tokens = tokensOf(ui.q);
    const overdueDays = Math.round((state.settings.overdueMonths || 3) * 30.4);
    const st = (g) => stats.get(g.id) || {};
    const isOverdue = (g) => !st(g).last || daysBetween(st(g).last) > overdueDays;

    let list = [...state.gardens.values()].filter(
      (g) => matchFacets(g, ui.facets) && textMatch(SEARCH_FIELDS.map((k) => g[k]), tokens),
    );
    const counts = {
      all: list.length,
      overdue: list.filter(isOverdue).length,
      never: list.filter((g) => !st(g).last).length,
      tasks: list.filter((g) => st(g).open > 0).length,
      fav: list.filter((g) => g.favorite).length,
    };
    if (ui.status === 'overdue') list = list.filter(isOverdue);
    else if (ui.status === 'never') list = list.filter((g) => !st(g).last);
    else if (ui.status === 'tasks') list = list.filter((g) => st(g).open > 0);
    else if (ui.status === 'fav') list = list.filter((g) => g.favorite);

    const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'he');
    if (ui.sort === 'oldest') list.sort((a, b) => (st(a).last || '').localeCompare(st(b).last || '') || byName(a, b));
    else if (ui.sort === 'recent') list.sort((a, b) => (st(b).last || '').localeCompare(st(a).last || '') || byName(a, b));
    else list.sort(byName);
    return { list, counts, overdueDays };
  }

  function renderList() {
    const stats = store.gardenStats();
    const { list, counts, overdueDays } = computeList(stats);
    filtered = list;

    $('#g-status').innerHTML = STATUS_CHIPS.map((c) =>
      `<button type="button" class="chip ${ui.status === c.key ? 'on' : ''}" data-status="${c.key}">${c.label} <span class="cnt">${counts[c.key]}</span></button>`).join('');

    const nf = activeFacetCount(ui.facets);
    $('#g-filter-btn').innerHTML = `סינון לפי בעלות / רכזת / יישוב${nf ? ` <span class="badge-count">${nf}</span>` : ''}`;
    const fEl = $('#g-facets');
    fEl.hidden = !ui.showFilters;
    if (ui.showFilters) {
      fEl.innerHTML = renderFacets([...state.gardens.values()], ui.facets) +
        (nf ? '<button type="button" class="link small" data-act="clear-filters">ניקוי הסינון</button>' : '');
    }

    const total = state.gardens.size;
    $('#g-count').textContent = list.length === total ? `${total} גנים` : `${list.length} מתוך ${total} גנים`;

    const listEl = $('#g-list');
    if (!total) {
      listEl.innerHTML = '<li class="empty small">עדיין אין גנים. אפשר להתחיל בכפתור "+ גן".</li>';
      return;
    }
    if (!list.length) {
      listEl.innerHTML = '<li class="empty small">לא נמצאו גנים שמתאימים לחיפוש.<br><button type="button" class="link" data-act="clear-filters">ניקוי החיפוש והסינון</button></li>';
      return;
    }
    listEl.innerHTML = list.map((g) => {
      const s = stats.get(g.id) || {};
      const cls = !s.last ? 'bad' : daysBetween(s.last) > overdueDays ? 'warn' : 'ok';
      return `<li><a class="g-item ${g.id === p.id ? 'sel' : ''}" href="#/garden/${g.id}">
        <div class="g-main">
          <div class="g-name">${g.favorite ? '<span class="fav">★</span> ' : ''}${esc(g.name)}</div>
          <div class="g-sub">${[g.city, g.address].filter(Boolean).map(esc).join(' · ')}</div>
          <div class="g-sub">${[g.ownerName, g.teacherName && 'גננת: ' + g.teacherName].filter(Boolean).map(esc).join(' · ')}</div>
        </div>
        <div class="g-side">
          <span class="badge ${cls}">${relDays(s.last)}</span>
          ${s.open ? `<span class="badge info">${s.open} משימות</span>` : ''}
          ${s.draft ? '<span class="badge warn">טיוטה</span>' : ''}
        </div>
      </a></li>`;
    }).join('');
  }

  // ---------- פרטי גן ----------

  function renderDetail() {
    if (p.mode === 'new') return renderForm(null);
    if (!p.id) {
      detail.innerHTML = state.gardens.size
        ? '<div class="empty"><div class="empty-icon">🏫</div><p>בחירת גן מהרשימה כדי לראות את פרטיו ולהתחיל ביקור.</p></div>'
        : `<div class="empty"><div class="empty-icon">🏫</div><h2>ברוכה הבאה!</h2>
           <p>עדיין לא הוזנו גנים. מוסיפים גן פעם אחת, ומאז בוחרים אותו מהרשימה בכל ביקור.</p>
           <p><a class="btn primary big" href="#/garden/new">+ הוספת הגן הראשון</a></p>
           <p class="muted small">כדי שהנתונים יגובו בענן, כדאי להגדיר חיבור במסך <a href="#/settings">הגדרות</a>.</p></div>`;
      return;
    }
    const g = state.gardens.get(p.id);
    if (!g) {
      detail.innerHTML = '<div class="empty"><p>הגן לא נמצא (ייתכן שנמחק).</p><a class="btn" href="#/gardens">חזרה לרשימה</a></div>';
      return;
    }
    if (p.mode === 'edit') return renderForm(g);

    const visits = store.gardenVisits(g.id);
    const open = store.gardenTasks(g.id).filter((t) => !t.done);
    const last = visits[0]?.date;
    detail.innerHTML = `
    <div class="detail">
      <div class="detail-head">
        <a class="back" href="#/gardens">‹ כל הגנים</a>
        <div class="title-row">
          <h2>${esc(g.name)}</h2>
          <button type="button" class="star ${g.favorite ? 'on' : ''}" data-act="fav" title="סימון כמועדף" aria-label="מועדף">${g.favorite ? '★' : '☆'}</button>
        </div>
        <div class="sub">${[g.code && 'סמל ' + g.code, g.city, g.address].filter(Boolean).map(esc).join(' · ')}</div>
        <div class="actions">
          <button type="button" class="btn primary big" data-act="new-visit">+ ביקור חדש</button>
          <a class="btn" href="#/garden/${g.id}/edit">עריכת פרטים</a>
          <button type="button" class="btn" data-act="print-garden">דוח גן (PDF)</button>
          <button type="button" class="btn" data-act="export-garden">אקסל</button>
        </div>
      </div>
      <div class="kpis">
        <div class="kpi"><span>ביקור אחרון</span><b>${last ? fmtDate(last) : '—'}</b><small>${relDays(last)}</small></div>
        <div class="kpi"><span>ביקורים</span><b>${visits.length}</b></div>
        <div class="kpi"><span>משימות פתוחות</span><b>${open.length}</b></div>
      </div>
      ${open.length ? `<section class="card"><h3>משימות פתוחות</h3><ul class="tasks">${open.map((t) => `
        <li><label class="task"><input type="checkbox" data-task="${t.id}"><span>${esc(t.text)}</span></label>
        <small class="muted">${state.visits.get(t.visitId) ? 'מביקור ' + fmtDate(state.visits.get(t.visitId).date) : ''}</small></li>`).join('')}</ul></section>` : ''}
      <section class="card"><h3>היסטוריית ביקורים</h3>
        ${visits.length ? `<ul class="visit-list">${visits.map(visitRow).join('')}</ul>` : '<p class="muted">עדיין לא נרשמו ביקורים בגן הזה.</p>'}
      </section>
      <section class="info-grid">${FORM_ORDER.map((k) => infoCard(SECTIONS[k], g)).join('')}</section>
    </div>`;
  }

  function visitRow(v) {
    const photos = store.visitPhotos(v.id).length;
    const snip = v.impression || v.goals || v.notes || v.natureCorner || '';
    const meta = [v.teacherName && 'גננת: ' + v.teacherName, v.childrenCount && v.childrenCount + ' ילדים', photos && '📷 ' + photos]
      .filter(Boolean).map(esc).join(' · ');
    return `<li><a class="v-item" href="#/visit/${v.id}">
      <div class="v-top"><b>${fmtDate(v.date)}</b>${v.status === 'draft' ? '<span class="badge warn">טיוטה</span>' : ''}<span class="muted small">${meta}</span></div>
      ${snip ? `<div class="v-snip">${esc(snip)}</div>` : ''}
    </a></li>`;
  }

  function infoCard(sec, g) {
    const val = (f) => {
      const v = g[f.key];
      if (!v) return '<span class="muted">—</span>';
      if (f.type === 'tel') return `<a href="${esc(telHref(v))}" dir="ltr">${esc(v)}</a>`;
      if (f.type === 'email') return `<a href="mailto:${esc(v)}" dir="ltr">${esc(v)}</a>`;
      return esc(v);
    };
    return `<div class="card info"><h3>${sec.title}</h3><dl>${sec.fields
      .map((f) => `<div><dt>${esc(f.label)}</dt><dd>${val(f)}</dd></div>`).join('')}</dl></div>`;
  }

  // ---------- טופס הוספה / עריכה ----------

  function renderForm(g) {
    const isNew = !g;
    const data = { ...(g || {}) };
    const cancelHref = isNew ? '#/gardens' : '#/garden/' + g.id;
    const lists = ALL_GARDEN_FIELDS.filter((f) => f.list).map((f) =>
      `<datalist id="dl-${f.key}">${store.distinctValues(f.key).map((v) => `<option value="${esc(v)}">`).join('')}</datalist>`).join('');
    detail.innerHTML = `
    <form class="detail garden-form" autocomplete="off" novalidate>
      <div class="detail-head"><a class="back" href="${cancelHref}">‹ ביטול</a><h2>${isNew ? 'גן חדש' : 'עריכת פרטי הגן'}</h2>
        <p class="muted small">רק שם הגן הוא שדה חובה. אפשר להשלים את השאר בכל זמן.</p></div>
      ${FORM_ORDER.map((k) => {
        const sec = SECTIONS[k];
        return `<fieldset class="card"><legend>${sec.title}</legend><div class="form-grid">${sec.fields.map((f) => `
          <label class="fld"><span>${esc(f.label)}${f.required ? ' <i class="req">*</i>' : ''}</span>
          <input name="${f.key}" type="${f.type || 'text'}" value="${esc(data[f.key] || '')}"
            ${f.inputmode ? `inputmode="${f.inputmode}"` : ''} ${f.list ? `list="dl-${f.key}"` : ''}
            ${f.type === 'tel' || f.type === 'email' ? 'dir="ltr"' : ''}></label>`).join('')}</div></fieldset>`;
      }).join('')}
      ${lists}
      <div class="form-actions sticky">
        <button type="submit" class="btn primary big">שמירה</button>
        <a class="btn" href="${cancelHref}">ביטול</a>
        ${isNew ? '' : '<button type="button" class="btn danger-ghost" data-act="delete-garden">מחיקת הגן</button>'}
      </div>
    </form>`;
    const form = detail.querySelector('form');
    form.addEventListener('input', () => { formDirty = true; });
    form.addEventListener('change', (e) => autofill(e.target, form));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const rec = g || {};
      const values = {};
      for (const f of ALL_GARDEN_FIELDS) values[f.key] = String(form.elements[f.key].value || '').trim();
      if (!values.name) {
        toast('יש למלא את שם הגן', { type: 'error' });
        form.elements.name.focus();
        return;
      }
      if (values.code) {
        const dup = [...state.gardens.values()].find((x) => x.id !== rec.id && x.code === values.code);
        if (dup && !(await confirmDialog(`סמל הגן ${values.code} כבר רשום בגן "${dup.name}". לשמור בכל זאת?`, { ok: 'שמירה' }))) return;
      }
      Object.assign(rec, values);
      formDirty = false;
      await store.save('gardens', rec);
      toast(isNew ? 'הגן נוסף ✓' : 'הפרטים נשמרו ✓');
      location.hash = '#/garden/' + rec.id;
    });
    if (isNew) setTimeout(() => form.elements.name.focus(), 50);
  }

  function autofill(input, form) {
    const deps = AUTOFILL[input.name];
    if (!deps) return;
    const val = norm(input.value);
    if (!val) return;
    const src = [...state.gardens.values()].find((x) => x.id !== p.id && norm(x[input.name]) === val && deps.some((d) => x[d]));
    if (!src) return;
    let n = 0;
    for (const d of deps) {
      const el = form.elements[d];
      if (el && !el.value && src[d]) { el.value = src[d]; n++; }
    }
    if (n) toast(`${n} שדות מולאו אוטומטית לפי הגן "${src.name}"`);
  }

  // ---------- אירועים ----------

  $('#g-q').addEventListener('input', (e) => { ui.q = e.target.value; renderList(); });
  $('#g-sort').addEventListener('change', (e) => { ui.sort = e.target.value; renderList(); });

  root.addEventListener('click', async (e) => {
    const t = e.target;
    const chip = t.closest('[data-status]');
    if (chip) { ui.status = chip.dataset.status; renderList(); return; }
    const fc = t.closest('[data-facet]');
    if (fc) { toggleFacet(ui.facets, fc.dataset.facet, fc.dataset.value); renderList(); return; }
    const act = t.closest('[data-act]')?.dataset.act;
    if (!act) return;
    const g = p.id ? state.gardens.get(p.id) : null;
    switch (act) {
      case 'toggle-filters': ui.showFilters = !ui.showFilters; renderList(); break;
      case 'clear-filters':
        clearFacets(ui.facets); ui.q = ''; ui.status = 'all'; $('#g-q').value = ''; renderList(); break;
      case 'export':
        if (!filtered.length) { toast('אין גנים לייצוא'); break; }
        await exportGardens(filtered, filtered.length === state.gardens.size ? 'כל הגנים' : 'לפי סינון');
        break;
      case 'fav': if (g) { g.favorite = !g.favorite; await store.save('gardens', g); } break;
      case 'new-visit': if (g) await startVisit(g); break;
      case 'print-garden': if (g) await printGarden(g.id); break;
      case 'export-garden': if (g) await exportGardens([g], g.name); break;
      case 'delete-garden':
        if (g && await confirmDialog(`למחוק את הגן "${g.name}" כולל כל הביקורים, המשימות והתמונות שלו?\nאי אפשר לבטל את הפעולה.`, { ok: 'מחיקה', danger: true })) {
          formDirty = false;
          await store.removeGarden(g.id);
          toast('הגן נמחק');
          location.hash = '#/gardens';
        }
        break;
    }
  });

  root.addEventListener('change', async (e) => {
    const cb = e.target.closest('[data-task]');
    if (!cb) return;
    const task = state.tasks.get(cb.dataset.task);
    if (!task) return;
    Object.assign(task, { done: true, doneAt: new Date().toISOString(), doneVisitId: null });
    await store.save('tasks', task);
    toast('המשימה סומנה כבוצעה', {
      action: 'ביטול',
      onAction: async () => { Object.assign(task, { done: false, doneAt: null }); await store.save('tasks', task); },
    });
  });

  function applyParams() {
    split.classList.toggle('has-detail', !!(p.id || p.mode === 'new'));
    for (const a of root.querySelectorAll('.g-item')) a.classList.toggle('sel', a.getAttribute('href') === '#/garden/' + p.id);
    renderDetail();
    detail.scrollTop = 0;
  }

  renderList();
  applyParams();

  return {
    setParams(np) { p = np; formDirty = false; applyParams(); },
    update() {
      renderList();
      if (p.mode !== 'edit' && p.mode !== 'new') renderDetail();
    },
    isDirty: () => formDirty,
  };
}
