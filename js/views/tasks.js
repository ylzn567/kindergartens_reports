// מסך משימות: כל משימות המעקב מכל הגנים, מקובצות לפי גן.
import * as store from '../store.js';
import { state } from '../store.js';
import { esc, fmtDate, toast } from '../util.js';

export function mountTasks(root) {
  let showDone = false;

  function render() {
    const tasks = [...state.tasks.values()].filter((t) => state.gardens.has(t.gardenId) && !!t.done === showDone);
    const groups = new Map();
    for (const t of tasks) {
      if (!groups.has(t.gardenId)) groups.set(t.gardenId, []);
      groups.get(t.gardenId).push(t);
    }
    const sorted = [...groups].map(([gid, ts]) => [state.gardens.get(gid), ts])
      .sort((a, b) => (a[0].name || '').localeCompare(b[0].name || '', 'he'));
    const origin = (t) => state.visits.get(t.visitId)?.date || t.createdAt;

    root.innerHTML = `<div class="page narrow">
      <div class="page-head"><h2>משימות ${showDone ? 'שבוצעו' : 'פתוחות'}</h2>
        <div class="seg"><button type="button" data-show="open" class="${showDone ? '' : 'on'}">פתוחות</button><button type="button" data-show="done" class="${showDone ? 'on' : ''}">בוצעו</button></div>
      </div>
      ${sorted.length ? sorted.map(([g, ts]) => `
        <section class="card"><h3><a href="#/garden/${g.id}">${esc(g.name)}</a> <small class="muted">${esc(g.city || '')}</small></h3>
          <ul class="tasks">${ts.sort((a, b) => (a.createdAt || '').localeCompare(b.createdAt || '')).map((t) => `
            <li><label class="task"><input type="checkbox" data-task="${t.id}" ${t.done ? 'checked' : ''}><span>${esc(t.text)}</span></label>
            <small class="muted">${t.done ? 'בוצעה ' + fmtDate(state.visits.get(t.doneVisitId)?.date || t.doneAt) : 'נקבעה ' + fmtDate(origin(t))}</small></li>`).join('')}
          </ul></section>`).join('')
      : `<div class="empty"><div class="empty-icon">${showDone ? '📋' : '🎉'}</div><p>${showDone ? 'אין משימות שבוצעו.' : 'אין משימות פתוחות.'}</p>
         <p class="muted small">משימות מוסיפים בתוך טופס הביקור, בחלק "משימות לביקור הבא".</p></div>`}
    </div>`;
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-show]');
    if (b) { showDone = b.dataset.show === 'done'; render(); }
  });
  root.addEventListener('change', async (e) => {
    const cb = e.target.closest('[data-task]');
    if (!cb) return;
    const t = state.tasks.get(cb.dataset.task);
    if (!t) return;
    Object.assign(t, { done: cb.checked, doneAt: cb.checked ? new Date().toISOString() : null, doneVisitId: cb.checked ? t.doneVisitId : null });
    await store.save('tasks', t);
    toast(cb.checked ? 'המשימה סומנה כבוצעה' : 'המשימה הוחזרה לפתוחות');
  });

  render();
  return { update: render };
}
