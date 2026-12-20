// הגדרות: חיבור לענן, תצוגה, ייצוא וגיבוי, אחסון, התקנה.
import * as store from '../store.js';
import { state } from '../store.js';
import * as sync from '../sync.js';
import { esc, fmtDateTime, toast, confirmDialog } from '../util.js';
import { exportGardens } from '../export.js';
import { exportBackup, importBackup } from '../backup.js';
import { APP_VERSION } from '../model.js';

let installPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; });

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

function statusText(st) {
  switch (st.state) {
    case 'off': return ['', 'הסנכרון לענן עוד לא הוגדר. הנתונים נשמרים כרגע רק במכשיר הזה.'];
    case 'logged-out': return ['warn', 'יש להתחבר כדי שהנתונים יגובו בענן.'];
    case 'offline': return ['warn', `אין חיבור לאינטרנט. ${st.pending ? st.pending + ' שינויים ממתינים ויישלחו כשהחיבור יחזור.' : ''}`];
    case 'syncing': return ['', 'מסנכרן…'];
    case 'error': return ['bad', 'שגיאה בסנכרון: ' + st.error];
    default: return st.pending ? ['warn', `${st.pending} שינויים ממתינים לשליחה`] : ['ok', 'הכל מגובה בענן ✓'];
  }
}

export function mountSettings(root) {
  root.innerHTML = `
  <div class="page narrow">
    <div class="page-head"><h2>הגדרות</h2></div>

    <section class="card" id="install-card" hidden></section>

    <section class="card">
      <h3>גיבוי וסנכרון לענן</h3>
      <div id="cloud-status"></div>
      <div id="cloud-login"></div>
      <details class="cfg" id="cloud-cfg">
        <summary>הגדרות חיבור (Supabase)</summary>
        <p class="muted small">את הכתובת והמפתח מקבלים פעם אחת בהקמת הפרויקט בענן – ראו הוראות בקובץ README.</p>
        <form id="cfg-form" class="form-grid one" autocomplete="off">
          <label class="fld"><span>כתובת הפרויקט (Project URL)</span><input name="url" type="url" dir="ltr" placeholder="https://xxxx.supabase.co"></label>
          <label class="fld"><span>מפתח ציבורי (anon / publishable key)</span><input name="key" dir="ltr" placeholder="eyJ… או sb_publishable_…"></label>
          <div><button type="submit" class="btn">שמירת הגדרות החיבור</button></div>
        </form>
      </details>
    </section>

    <section class="card">
      <h3>תצוגה</h3>
      <label class="fld"><span>גן נחשב "לא בוקר זמן רב" אחרי</span>
        <select id="s-overdue">${[1, 2, 3, 4, 5, 6, 9, 12].map((n) => `<option value="${n}">${n === 1 ? 'חודש' : n === 2 ? 'חודשיים' : n + ' חודשים'}</option>`).join('')}</select>
      </label>
    </section>

    <section class="card">
      <h3>ייצוא וגיבוי</h3>
      <p class="muted small">ייצוא לאקסל כולל גיליון ביקורים, גיליון גנים וגיליון משימות. ייצוא לפי סינון זמין במסכי "גנים" ו"ביקורים".
        קובץ גיבוי מאפשר לשחזר הכל גם בלי הענן.</p>
      <div class="btn-row">
        <button type="button" class="btn" data-act="export-all">ייצוא כל הנתונים לאקסל</button>
        <button type="button" class="btn" data-act="backup">שמירת קובץ גיבוי</button>
        <label class="btn">שחזור מקובץ גיבוי<input type="file" accept=".json,application/json" hidden id="s-restore"></label>
      </div>
      <label class="check"><input type="checkbox" id="s-bk-photos" checked> לכלול תמונות בקובץ הגיבוי</label>
    </section>

    <section class="card">
      <h3>אחסון במכשיר</h3>
      <p id="s-storage" class="muted small">…</p>
    </section>

    <p class="muted small center">ביקורי גנים · גרסה ${APP_VERSION}</p>
  </div>`;

  const $ = (s) => root.querySelector(s);

  // ---------- התקנה ----------
  function renderInstall() {
    const el = $('#install-card');
    if (isStandalone()) { el.hidden = true; return; }
    if (installPrompt) {
      el.hidden = false;
      el.innerHTML = '<h3>התקנה על המכשיר</h3><p class="muted small">התקנה מוסיפה אייקון למסך הבית ומאפשרת לפתוח את האפליקציה גם בלי אינטרנט.</p><button type="button" class="btn primary" data-act="install">התקנת האפליקציה</button>';
    } else if (isIOS()) {
      el.hidden = false;
      el.innerHTML = '<h3>התקנה על האייפד</h3><p class="small">בספארי: כפתור השיתוף <b>⬆</b> ← <b>"הוספה למסך הבית"</b>. מומלץ מאוד – כך האפליקציה נפתחת גם בלי אינטרנט והנתונים לא נמחקים אוטומטית.</p>';
    } else {
      el.hidden = true;
    }
  }

  // ---------- ענן ----------
  function renderCloudStatus() {
    const st = sync.status;
    const [cls, txt] = statusText(st);
    const user = sync.currentUser();
    $('#cloud-status').innerHTML = `
      <div class="status-box ${cls}">${esc(txt)}
        ${st.lastSync ? `<div class="muted small">סנכרון אחרון: ${fmtDateTime(st.lastSync)}</div>` : ''}
        ${user && sync.isLoggedIn() ? `<div class="muted small">חשבון: <span dir="ltr">${esc(user.email || '')}</span></div>` : ''}
      </div>
      ${sync.isLoggedIn() ? `<div class="btn-row">
        <button type="button" class="btn primary" data-act="sync" ${st.state === 'syncing' ? 'disabled' : ''}>סנכרון עכשיו</button>
        <button type="button" class="btn" data-act="test">בדיקת חיבור</button>
        <button type="button" class="btn danger-ghost" data-act="logout">התנתקות</button>
      </div>` : ''}`;
  }

  function renderCloudForms() {
    const cfg = sync.getConfig();
    const f = $('#cfg-form');
    f.elements.url.value = cfg.url;
    f.elements.key.value = cfg.key;
    $('#cloud-cfg').open = !sync.isConfigured();
    $('#cloud-login').innerHTML = sync.isConfigured() && !sync.isLoggedIn() ? `
      <form id="login-form" class="form-grid one" autocomplete="on">
        <label class="fld"><span>אימייל</span><input name="email" type="email" dir="ltr" autocomplete="username" required></label>
        <label class="fld"><span>סיסמה</span><input name="password" type="password" dir="ltr" autocomplete="current-password" required></label>
        <div><button type="submit" class="btn primary">התחברות</button></div>
      </form>` : '';
    $('#login-form')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const btn = e.target.querySelector('button');
      btn.disabled = true;
      try {
        await sync.signIn(fd.get('email'), fd.get('password'));
        toast('מחוברים ✓ הנתונים מסתנכרנים');
        renderCloudForms();
      } catch (err) {
        toast(err.message, { type: 'error', timeout: 6000 });
      } finally {
        btn.disabled = false;
      }
    });
  }

  $('#cfg-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await sync.configure(fd.get('url'), fd.get('key'));
      toast('הגדרות החיבור נשמרו');
      renderCloudForms();
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  });

  // ---------- תצוגה ----------
  $('#s-overdue').value = String(state.settings.overdueMonths || 3);
  $('#s-overdue').addEventListener('change', (e) => store.saveSettings({ overdueMonths: Number(e.target.value) }));

  // ---------- גיבוי ----------
  $('#s-restore').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!(await confirmDialog('לשחזר מהקובץ? רשומות חסרות יתווספו ורשומות ישנות יעודכנו. שום דבר לא יימחק.', { ok: 'שחזור' }))) return;
    try {
      const { added, updated } = await importBackup(file);
      toast(`השחזור הושלם: ${added} נוספו, ${updated} עודכנו`);
      sync.refreshPending();
      sync.syncNow();
    } catch (err) {
      toast(err.message, { type: 'error' });
    }
  });

  // ---------- אחסון ----------
  async function renderStorage() {
    const el = $('#s-storage');
    try {
      const est = await navigator.storage?.estimate?.();
      const persisted = await navigator.storage?.persisted?.();
      const mb = est ? (est.usage / 1048576).toFixed(1) : '?';
      el.innerHTML = `${state.gardens.size} גנים · ${state.visits.size} ביקורים · ${state.photos.size} תמונות · כ-${mb} MB בשימוש.<br>` +
        (persisted ? 'האחסון מוגן מפני מחיקה אוטומטית ✓'
          : 'הדפדפן עלול לפנות נתונים אם המכשיר מתמלא. <button type="button" class="link small" data-act="persist">בקשת אחסון קבוע</button>');
    } catch {
      el.textContent = '';
    }
  }

  root.addEventListener('click', async (e) => {
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!act) return;
    try {
      if (act === 'sync') await sync.syncNow();
      else if (act === 'test') { await sync.testConnection(); toast('החיבור לענן תקין ✓'); }
      else if (act === 'logout') {
        if (await confirmDialog('להתנתק מהענן? הנתונים יישארו במכשיר, אבל לא יגובו עד להתחברות מחדש.', { ok: 'התנתקות' })) {
          await sync.signOut();
          renderCloudForms();
        }
      } else if (act === 'export-all') {
        if (!state.gardens.size) { toast('אין עדיין נתונים לייצוא'); return; }
        await exportGardens([...state.gardens.values()], 'כל הנתונים');
      } else if (act === 'backup') await exportBackup($('#s-bk-photos').checked);
      else if (act === 'persist') {
        const ok = await navigator.storage?.persist?.();
        toast(ok ? 'האחסון הוגדר כקבוע ✓' : 'הדפדפן לא אישר. התקנת האפליקציה למסך הבית בדרך כלל פותרת זאת.');
        renderStorage();
      } else if (act === 'install' && installPrompt) {
        installPrompt.prompt();
        await installPrompt.userChoice;
        installPrompt = null;
        renderInstall();
      }
    } catch (err) {
      toast(err.message, { type: 'error', timeout: 6000 });
    }
  });

  renderInstall();
  renderCloudForms();
  const unsub = sync.onStatus(renderCloudStatus);
  renderStorage();

  return {
    unmount() { unsub(); },
    update(kind) { if (kind !== 'settings') renderStorage(); },
  };
}
