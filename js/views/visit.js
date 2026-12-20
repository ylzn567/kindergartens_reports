// טופס ביקור: שמירה אוטומטית, העתקה מהביקור הקודם, הכתבה קולית, משימות מעקב ותמונות.
import * as store from '../store.js';
import { state } from '../store.js';
import { esc, fmtDate, todayISO, debounce, toast, confirmDialog, compressImage, viewImage } from '../util.js';
import { VISIT_TEXT_FIELDS } from '../model.js';
import { printVisit } from '../print.js';

const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const FIELDS = new Set(['date', 'teacherName', 'childrenCount', ...VISIT_TEXT_FIELDS.map((f) => f.key)]);
const byCreated = (a, b) => (a.createdAt || '').localeCompare(b.createdAt || '');

function autosize(ta) {
  ta.style.height = 'auto';
  ta.style.height = Math.max(ta.scrollHeight + 2, 90) + 'px';
}

export function mountVisit(root, params) {
  const v = state.visits.get(params.id);
  if (!v) {
    root.innerHTML = '<div class="page"><div class="empty"><p>הביקור לא נמצא (ייתכן שנמחק).</p><a class="btn" href="#/gardens">חזרה לגנים</a></div></div>';
    return {};
  }
  const g = state.gardens.get(v.gardenId) || { id: v.gardenId, name: '(גן שנמחק)' };
  const prev = store.previousVisit(v);
  const urls = new Map();
  const wide = window.innerWidth >= 1000;
  let recog = null;
  let deleted = false;

  root.innerHTML = `
  <div class="page visit-page ${prev ? 'has-prev' : ''}">
    <form class="visit-form" autocomplete="off" novalidate>
      <div class="card visit-head">
        <div class="crumbs"><a href="#/garden/${g.id}">‹ ${esc(g.name)}</a><span class="save-state" id="save-state"></span></div>
        <h2>ביקור בגן ${esc(g.name)} <span id="status-badge"></span></h2>
        <div class="form-grid three">
          <label class="fld"><span>תאריך הביקור</span><input type="date" name="date" required></label>
          <label class="fld"><span>שם הגננת</span><input name="teacherName"></label>
          <label class="fld"><span>מס' ילדים</span><input name="childrenCount" type="number" inputmode="numeric" min="0" max="200"></label>
        </div>
      </div>
      <div class="card">
        ${VISIT_TEXT_FIELDS.map((f) => `
        <div class="fld long">
          <div class="fld-head"><label for="f-${f.key}">${esc(f.label)}</label>
            <span class="fld-tools">
              ${prev?.[f.key] ? `<button type="button" class="link small" data-copy="${f.key}">העתקה מהביקור הקודם</button>` : ''}
              ${SR ? `<button type="button" class="mic" data-mic="${f.key}" title="הכתבה קולית" aria-label="הכתבה קולית">🎤</button>` : ''}
            </span>
          </div>
          <textarea id="f-${f.key}" name="${f.key}" rows="3"></textarea>
        </div>`).join('')}
      </div>
      <div class="card" id="tasks-card"></div>
      <div class="card" id="photos-card"></div>
      <div class="form-actions sticky">
        <button type="button" class="btn primary big" data-act="finish" id="finish-btn"></button>
        <button type="button" class="btn" data-act="print">הדפסה / PDF</button>
        <button type="button" class="btn danger-ghost" data-act="delete">מחיקת הביקור</button>
      </div>
    </form>
    ${prev ? `
    <details class="card prev-visit" ${wide ? 'open' : ''}>
      <summary>הביקור הקודם · ${fmtDate(prev.date)}</summary>
      <div class="prev-body">
        <div class="muted small">${[prev.teacherName && 'גננת: ' + prev.teacherName, prev.childrenCount && prev.childrenCount + ' ילדים'].filter(Boolean).map(esc).join(' · ')}</div>
        ${VISIT_TEXT_FIELDS.filter((f) => prev[f.key]).map((f) => `<div class="prev-field"><h4>${esc(f.label)}</h4><p>${esc(prev[f.key])}</p></div>`).join('') || '<p class="muted">אין תוכן בביקור הקודם.</p>'}
        <a class="link small" href="#/visit/${prev.id}">פתיחת הביקור הקודם</a>
      </div>
    </details>` : ''}
  </div>`;

  const form = root.querySelector('form');
  const saveState = root.querySelector('#save-state');
  form.elements.date.value = v.date || todayISO();
  form.elements.teacherName.value = v.teacherName || '';
  form.elements.childrenCount.value = v.childrenCount ?? '';
  for (const f of VISIT_TEXT_FIELDS) form.elements[f.key].value = v[f.key] || '';
  requestAnimationFrame(() => form.querySelectorAll('textarea').forEach(autosize));

  function renderStatus() {
    root.querySelector('#status-badge').innerHTML = v.status === 'draft' ? '<span class="badge warn">טיוטה</span>' : '<span class="badge ok">הושלם</span>';
    root.querySelector('#finish-btn').textContent = v.status === 'draft' ? 'סיום ביקור ✓' : 'שמירה וחזרה לגן';
  }
  renderStatus();

  // ---------- שמירה אוטומטית ----------

  const persist = debounce(async () => {
    await store.save('visits', v);
    saveState.textContent = 'נשמר ✓';
    saveState.className = 'save-state ok';
  }, 700);

  form.addEventListener('input', (e) => {
    const t = e.target;
    if (!FIELDS.has(t.name)) return;
    v[t.name] = t.value;
    saveState.textContent = 'שומר…';
    saveState.className = 'save-state';
    if (t.tagName === 'TEXTAREA') autosize(t);
    persist();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  form.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
    e.preventDefault();
    if (e.target.id === 'new-task') addTask();
  });

  const onVis = () => { if (document.visibilityState === 'hidden') persist.flush(); };
  document.addEventListener('visibilitychange', onVis);

  // ---------- משימות ----------

  function renderTasks() {
    const all = [...state.tasks.values()].filter((t) => t.gardenId === v.gardenId);
    const fromPrev = all.filter((t) => t.visitId !== v.id && (!t.done || t.doneVisitId === v.id)).sort(byCreated);
    const mine = all.filter((t) => t.visitId === v.id).sort(byCreated);
    const card = root.querySelector('#tasks-card');
    const oldInput = card.querySelector('#new-task');
    const draft = oldInput?.value || '';
    const hadFocus = document.activeElement === oldInput;
    card.innerHTML = `
      ${fromPrev.length ? `<h3>משימות פתוחות מביקורים קודמים</h3>
        <p class="muted small">לסמן ✓ את מה שבוצע — זה יירשם בביקור הזה.</p>
        <ul class="tasks">${fromPrev.map((t) => `<li><label class="task"><input type="checkbox" data-task-done="${t.id}" ${t.done ? 'checked' : ''}><span>${esc(t.text)}</span></label>
          <small class="muted">${state.visits.get(t.visitId) ? 'מביקור ' + fmtDate(state.visits.get(t.visitId).date) : ''}</small></li>`).join('')}</ul>` : ''}
      <h3>משימות לביקור הבא</h3>
      ${mine.length
        ? `<ul class="tasks">${mine.map((t) => `<li><span class="task-text">• ${esc(t.text)}${t.done ? ' <span class="badge ok">בוצע</span>' : ''}</span>
            <button type="button" class="icon-btn" data-task-del="${t.id}" aria-label="מחיקת משימה">✕</button></li>`).join('')}</ul>`
        : '<p class="muted small">מה צריך לבדוק או לעקוב אחריו בביקור הבא? המשימות יופיעו כאן בביקור הבא בגן, וגם במסך "משימות".</p>'}
      <div class="add-row"><input id="new-task" placeholder="לדוגמה: לבדוק שפינת הטבע חודשה" enterkeyhint="done"><button type="button" class="btn" data-act="add-task">הוספה</button></div>`;
    const inp = card.querySelector('#new-task');
    inp.value = draft;
    if (hadFocus) inp.focus();
  }

  async function addTask() {
    const inp = root.querySelector('#new-task');
    const text = inp.value.trim();
    if (!text) { inp.focus(); return; }
    inp.value = '';
    await store.save('tasks', { gardenId: v.gardenId, visitId: v.id, text, done: false, doneAt: null, doneVisitId: null });
    root.querySelector('#new-task')?.focus();
  }

  // ---------- תמונות ----------

  function renderPhotos() {
    const photos = store.visitPhotos(v.id);
    const card = root.querySelector('#photos-card');
    card.innerHTML = `<h3>תמונות ${photos.length ? `<small class="muted">(${photos.length})</small>` : ''}</h3>
      <div class="photo-grid">
        ${photos.map((p) => `<div class="ph"><img alt="" data-photo="${p.id}"><button type="button" class="ph-del" data-photo-del="${p.id}" aria-label="מחיקת תמונה">✕</button></div>`).join('')}
        <label class="ph-add"><input type="file" accept="image/*" multiple hidden id="photo-input"><span class="ph-add-icon">📷</span><span>הוספת תמונות</span></label>
      </div>`;
    card.querySelector('#photo-input').addEventListener('change', onPhotos);
    card.querySelectorAll('img[data-photo]').forEach(loadThumb);
  }

  async function loadThumb(img) {
    const id = img.dataset.photo;
    let url = urls.get(id);
    if (!url) {
      const p = state.photos.get(id);
      const b = p && (await store.photoBlob(p));
      if (!b) { img.closest('.ph')?.classList.add('missing'); return; }
      url = URL.createObjectURL(b);
      urls.set(id, url);
    }
    img.src = url;
  }

  async function onPhotos(e) {
    const files = [...e.target.files];
    e.target.value = '';
    if (!files.length) return;
    if (files.length > 1) toast(`מעבד ${files.length} תמונות…`);
    for (const f of files) {
      try {
        const { blob, width, height } = await compressImage(f);
        await store.addPhoto(v, blob, width, height);
      } catch (err) {
        console.error(err);
        toast('לא ניתן היה לטעון את התמונה', { type: 'error' });
      }
    }
  }

  // ---------- הכתבה קולית ----------

  function toggleMic(btn) {
    if (recog) { recog.stop(); return; }
    const ta = form.elements[btn.dataset.mic];
    recog = new SR();
    recog.lang = 'he-IL';
    recog.continuous = true;
    recog.interimResults = false;
    recog.onresult = (ev) => {
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        if (!ev.results[i].isFinal) continue;
        const txt = ev.results[i][0].transcript.trim();
        if (!txt) continue;
        ta.value = ta.value ? ta.value.replace(/\s*$/, ' ') + txt : txt;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      }
    };
    recog.onerror = (ev) => {
      if (ev.error === 'not-allowed') toast('אין הרשאה למיקרופון', { type: 'error' });
      else if (ev.error === 'network') toast('הכתבה בכפתור הזה דורשת אינטרנט. אפשר להשתמש במיקרופון של המקלדת.');
    };
    recog.onend = () => { btn.classList.remove('rec'); recog = null; };
    btn.classList.add('rec');
    recog.start();
  }

  // ---------- פעולות ----------

  async function finish() {
    if (!form.elements.date.value) { toast('יש לבחור תאריך ביקור', { type: 'error' }); return; }
    persist.cancel();
    const wasDone = v.status === 'done';
    v.status = 'done';
    await store.save('visits', v);
    const gLive = state.gardens.get(g.id);
    const tn = (v.teacherName || '').trim();
    if (gLive && tn && tn !== (gLive.teacherName || '').trim()) {
      const msg = gLive.teacherName
        ? `שם הגננת בביקור ("${tn}") שונה מהרשום בפרטי הגן ("${gLive.teacherName}"). לעדכן את פרטי הגן?`
        : `לשמור את "${tn}" כשם הגננת בפרטי הגן?`;
      if (await confirmDialog(msg, { ok: 'עדכון', cancel: 'לא' })) {
        gLive.teacherName = tn;
        await store.save('gardens', gLive);
      }
    }
    toast(wasDone ? 'השינויים נשמרו ✓' : 'הביקור הושלם ונשמר ✓');
    location.hash = '#/garden/' + g.id;
  }

  root.addEventListener('click', async (e) => {
    const t = e.target;
    const copy = t.closest('[data-copy]');
    if (copy) {
      const k = copy.dataset.copy;
      const ta = form.elements[k];
      ta.value = ta.value.trim() ? ta.value.trimEnd() + '\n' + prev[k] : prev[k];
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      toast('הטקסט הועתק – אפשר לערוך אותו');
      return;
    }
    const mic = t.closest('[data-mic]');
    if (mic) { toggleMic(mic); return; }
    const pdel = t.closest('[data-photo-del]');
    if (pdel) {
      if (await confirmDialog('למחוק את התמונה?', { ok: 'מחיקה', danger: true })) {
        const id = pdel.dataset.photoDel;
        if (urls.has(id)) { URL.revokeObjectURL(urls.get(id)); urls.delete(id); }
        await store.remove('photos', id);
      }
      return;
    }
    const img = t.closest('img[data-photo]');
    if (img?.src) { viewImage(img.src); return; }
    const tdel = t.closest('[data-task-del]');
    if (tdel) { await store.remove('tasks', tdel.dataset.taskDel); return; }

    const act = t.closest('[data-act]')?.dataset.act;
    if (act === 'add-task') addTask();
    else if (act === 'finish') finish();
    else if (act === 'print') { await persist.flush(); printVisit(v.id); }
    else if (act === 'delete') {
      if (await confirmDialog('למחוק את הביקור, כולל התמונות והמשימות שנוספו בו?', { ok: 'מחיקה', danger: true })) {
        persist.cancel();
        deleted = true;
        await store.removeVisit(v.id);
        toast('הביקור נמחק');
        location.hash = '#/garden/' + g.id;
      }
    }
  });

  root.addEventListener('change', async (e) => {
    const cb = e.target.closest('[data-task-done]');
    if (!cb) return;
    const task = state.tasks.get(cb.dataset.taskDone);
    if (!task) return;
    Object.assign(task, {
      done: cb.checked,
      doneAt: cb.checked ? new Date().toISOString() : null,
      doneVisitId: cb.checked ? v.id : null,
    });
    await store.save('tasks', task);
  });

  function isEmpty() {
    return v.status === 'draft'
      && !VISIT_TEXT_FIELDS.some((f) => String(v[f.key] || '').trim())
      && !String(v.childrenCount ?? '').trim()
      && !store.visitPhotos(v.id).length
      && ![...state.tasks.values()].some((t) => t.visitId === v.id || t.doneVisitId === v.id);
  }

  renderTasks();
  renderPhotos();

  return {
    update(kind) {
      if (deleted) return;
      if (kind === 'tasks') renderTasks();
      if (kind === 'photos') renderPhotos();
    },
    async unmount() {
      document.removeEventListener('visibilitychange', onVis);
      recog?.stop();
      if (!deleted) {
        await persist.flush();
        if (state.visits.has(v.id) && isEmpty()) {
          await store.removeVisit(v.id);
          toast('הביקור היה ריק ולכן לא נשמר');
        }
      }
      urls.forEach((u) => URL.revokeObjectURL(u));
    },
  };
}
