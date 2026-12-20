// נקודת הכניסה: טעינה, ניווט, סרגל עליון, סנכרון אוטומטי ו-Service Worker.
import * as store from './store.js';
import * as sync from './sync.js';
import { debounce, toast, fmtDateTime, esc } from './util.js';
import { mountGardens } from './views/gardens.js';
import { mountVisit } from './views/visit.js';
import { mountVisits } from './views/visits.js';
import { mountTasks } from './views/tasks.js';
import { mountSettings } from './views/settings.js';

const MOUNTS = { gardens: mountGardens, visit: mountVisit, visits: mountVisits, tasks: mountTasks, settings: mountSettings };
const TAB_OF = { gardens: 'gardens', visit: 'gardens', visits: 'visits', tasks: 'tasks', settings: 'settings' };

const viewEl = document.getElementById('view');
let current = null;
let lastHash = '';
let skipNext = false;

function route() {
  const [a, b, c] = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  switch (a) {
    case 'garden':
      if (b === 'new') return { name: 'gardens', params: { mode: 'new' } };
      return { name: 'gardens', params: { id: b, mode: c === 'edit' ? 'edit' : 'view' } };
    case 'visit': return { name: 'visit', params: { id: b } };
    case 'visits': return { name: 'visits', params: {} };
    case 'tasks': return { name: 'tasks', params: {} };
    case 'settings': return { name: 'settings', params: {} };
    default: return { name: 'gardens', params: {} };
  }
}

function navigate() {
  if (skipNext) { skipNext = false; return; }
  if (current?.ctrl?.isDirty?.() && !window.confirm('יש שינויים שלא נשמרו. לצאת בלי לשמור?')) {
    skipNext = true;
    location.hash = lastHash;
    return;
  }
  lastHash = location.hash;
  const r = route();
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === TAB_OF[r.name]));

  if (current && current.name === r.name && current.ctrl.setParams) {
    current.ctrl.setParams(r.params);
    return;
  }
  try { current?.ctrl?.unmount?.(); } catch (e) { console.error(e); }
  // מיכל חדש לכל מסך – כך מאזיני האירועים של המסך הקודם נעלמים איתו
  const host = document.createElement('div');
  host.className = 'view-' + r.name;
  viewEl.replaceChildren(host);
  current = { name: r.name, ctrl: MOUNTS[r.name](host, r.params) || {} };
  window.scrollTo(0, 0);
}

// ---------- סרגל עליון ----------

const pill = document.getElementById('sync-pill');
function renderPill(st) {
  const map = {
    off: ['muted', '☁ ענן לא מוגדר'],
    'logged-out': ['warn', '☁ נדרשת התחברות'],
    offline: ['warn', `⚡ אופליין${st.pending ? ` · ${st.pending} ממתינים` : ''}`],
    syncing: ['busy', '↻ מסנכרן…'],
    error: ['bad', '⚠ שגיאת סנכרון'],
    ok: st.pending ? ['warn', `↑ ${st.pending} ממתינים`] : ['ok', '✓ מגובה'],
  };
  const [cls, text] = map[st.state] || map.ok;
  pill.className = 'sync-pill ' + cls;
  pill.textContent = text;
  pill.title = st.lastSync ? 'סנכרון אחרון: ' + fmtDateTime(st.lastSync) : '';
}
pill.addEventListener('click', () => {
  if (sync.isConfigured() && sync.isLoggedIn() && navigator.onLine) sync.syncNow();
  else location.hash = '#/settings';
});

function renderBadges() {
  const n = store.openTasksCount();
  const b = document.getElementById('tasks-badge');
  b.hidden = !n;
  b.textContent = n;
}

// ---------- Service Worker (עבודה בלי אינטרנט) ----------

function registerSW() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  const hadController = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    setInterval(() => reg.update().catch(() => {}), 60 * 60 * 1000);
  }).catch((e) => console.warn('SW registration failed', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (hadController) toast('גרסה חדשה של האפליקציה מוכנה', { action: 'רענון', onAction: () => location.reload(), timeout: 20000 });
  });
}

// ---------- הפעלה ----------

async function start() {
  try {
    await store.load();
    await sync.init();
  } catch (e) {
    viewEl.innerHTML = `<div class="page"><div class="empty"><h2>לא ניתן לפתוח את האחסון המקומי</h2>
      <p>${esc(e.message || e)}</p><p class="muted small">ייתכן שהדפדפן במצב גלישה פרטית. יש לפתוח את האפליקציה בחלון רגיל.</p></div></div>`;
    return;
  }

  const syncSoon = debounce(() => sync.syncNow(), 4000);
  store.setAfterWrite(() => { sync.refreshPending(); syncSoon(); });
  store.onChange((kind) => {
    try { current?.ctrl?.update?.(kind); } catch (e) { console.error(e); }
    renderBadges();
  });
  sync.onStatus(renderPill);

  window.addEventListener('hashchange', navigate);
  window.addEventListener('online', () => { sync.refreshState(); sync.syncNow(); });
  window.addEventListener('offline', () => sync.refreshState());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') sync.syncNow(); });
  setInterval(() => sync.syncNow(), 5 * 60 * 1000);

  renderBadges();
  navigate();
  sync.syncNow();
  registerSW();
  navigator.storage?.persist?.().catch(() => {});
}

start();
