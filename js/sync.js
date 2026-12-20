// סנכרון לשרת של האפליקציה (server/server.mjs) – בלי ספריות חיצוניות.
// עיקרון: הכל נשמר קודם במכשיר; כשיש חיבור – שולחים את מה שממתין ומושכים שינויים.
import * as db from './db.js';
import * as store from './store.js';

const PAGE = 500;
const API = new URL('api/', document.baseURI).href; // אותו שרת שממנו נטענה האפליקציה
const RENEW_BEFORE = 30 * 86400; // חידוש ההתחברות כשנשארו פחות מ-30 יום

let session = null; // { token, expires_at, user: { id, email } }

export const status = { state: 'logged-out', lastSync: null, error: null, pending: 0, unreachable: false, server: null };
const subs = new Set();
export function onStatus(fn) { subs.add(fn); fn(status); return () => subs.delete(fn); }
function publish(patch) {
  Object.assign(status, patch);
  for (const fn of subs) { try { fn(status); } catch (e) { console.error(e); } }
}

class OfflineError extends Error {}

export const isLoggedIn = () => !!session?.token;
export const currentUser = () => session?.user || null;

function baseState() {
  if (!isLoggedIn()) return 'logged-out';
  if (!navigator.onLine || status.unreachable) return 'offline';
  return status.error ? 'error' : 'ok';
}
export function refreshState() { publish({ state: baseState() }); }

export async function init() {
  session = (await db.getMeta('session')) || null;
  if (session && !session.token) session = null; // התחברות מגרסה ישנה (Supabase)
  status.lastSync = (await db.getMeta('lastSync')) || null;
  store.setPhotoFetcher(downloadPhoto);
  refreshState();
  await refreshPending();
}

export async function refreshPending() {
  let n = 0;
  for (const k of db.KINDS) n += (await db.getAll(k)).filter((r) => r.dirty).length;
  publish({ pending: n });
  return n;
}

// ---------- רשת ----------

async function http(url, opts) {
  try {
    const r = await fetch(url, opts);
    if (status.unreachable) publish({ unreachable: false });
    return r;
  } catch {
    throw new OfflineError('אין חיבור לשרת');
  }
}

async function call(path, { method = 'GET', body, headers = {}, auth = true } = {}) {
  const h = { ...headers };
  if (auth) h.Authorization = 'Bearer ' + (await token());
  const r = await http(API + path, { method, headers: h, body });
  if (r.ok) return r;
  const j = await r.json().catch(() => null);
  if (r.status === 401 && auth) {
    await signOut();
    throw new Error('ההתחברות פגה או שהסיסמה שונתה – יש להתחבר מחדש בהגדרות');
  }
  let msg = j?.message || `שגיאת שרת ${r.status}`;
  if (!j && r.status === 404) msg = 'השרת לא תומך בסנכרון – האם נפרסה הגרסה העדכנית?';
  const e = new Error(msg);
  e.status = r.status;
  throw e;
}

const json = (obj) => ({ body: JSON.stringify(obj), headers: { 'Content-Type': 'application/json' } });

async function setSession(j) {
  session = { token: j.token, expires_at: j.expires_at, user: j.user };
  await db.setMeta('session', session);
}

async function token() {
  if (!session) throw new Error('לא מחוברים לשרת');
  if (session.expires_at - Date.now() / 1000 < RENEW_BEFORE) {
    const r = await http(API + 'refresh', { method: 'POST', headers: { Authorization: 'Bearer ' + session.token } });
    if (r.ok) await setSession(await r.json());
    // אם החידוש נכשל, ממשיכים עם הטוקן הקיים; השרת יחזיר 401 אם הוא כבר לא בתוקף
  }
  return session.token;
}

export async function signIn(email, password) {
  const r = await call('login', { method: 'POST', auth: false, ...json({ email: String(email).trim(), password }) });
  const j = await r.json();
  const prevUser = await db.getMeta('syncUser');
  if (prevUser && prevUser !== j.user?.id) await db.setMeta('serverCursor', 0);
  await db.setMeta('syncUser', j.user?.id);
  await setSession(j);
  publish({ error: null, state: baseState() });
  syncNow();
}

export async function signOut() {
  session = null;
  await db.setMeta('session', null);
  publish({ error: null, server: null, state: baseState() });
}

export async function testConnection() {
  await checkServer();
  return true;
}

// ---------- סנכרון ----------

let running = null;
let again = false;

export function syncNow() {
  if (running) { again = true; return running; }
  running = (async () => {
    try {
      do { again = false; await doSync(); } while (again);
    } finally {
      running = null;
    }
  })();
  return running;
}

async function doSync() {
  if (!isLoggedIn() || !navigator.onLine) { refreshState(); return; }
  publish({ state: 'syncing' });
  try {
    await checkServer();
    await push();
    const changed = await pull();
    const now = new Date().toISOString();
    await db.setMeta('lastSync', now);
    publish({ lastSync: now, error: null, unreachable: false });
    for (const k of changed) store.emit(k);
  } catch (e) {
    console.warn('sync failed', e);
    if (e instanceof OfflineError) publish({ unreachable: true });
    else if (isLoggedIn()) publish({ error: e.message });
  }
  await refreshPending();
  refreshState();
}

/** בודק את השרת. אם מאגר הנתונים בשרת התחלף (נמחק), שולחים אליו שוב את כל מה שיש במכשיר. */
async function checkServer() {
  const info = await (await call('info')).json();
  publish({ server: info });
  const known = await db.getMeta('serverStore');
  if (known === info.store) return;
  if (known) {
    console.warn('server store changed – re-uploading everything');
    await markAllDirty();
    await db.setMeta('serverCursor', 0);
  }
  await db.setMeta('serverStore', info.store);
}

async function markAllDirty() {
  for (const kind of db.KINDS) {
    for (const r of await db.getAll(kind)) {
      const patch = { dirty: 1 };
      if (kind === 'photos' && !r.deleted && (await db.getBlob(r.id))) patch.uploaded = false;
      await store.patchLocal(kind, r.id, patch);
    }
  }
}

function toRow(kind, r) {
  const { dirty: _dirty, ...data } = r;
  return { id: r.id, kind, data, updated_at: r.updatedAt, deleted: !!r.deleted };
}

async function push() {
  for (const kind of db.KINDS) {
    const dirty = (await db.getAll(kind)).filter((r) => r.dirty);
    if (!dirty.length) continue;

    if (kind === 'photos') {
      for (const p of dirty) {
        if (p.deleted) {
          if (p.path) await call(`photos/${p.id}`, { method: 'DELETE' });
          continue;
        }
        if (!p.uploaded) {
          const blob = await db.getBlob(p.id);
          if (!blob) continue;
          await call(`photos/${p.id}`, { method: 'PUT', headers: { 'Content-Type': blob.type || 'image/jpeg' }, body: blob });
          p.uploaded = true;
          p.path = p.id;
          await store.patchLocal('photos', p.id, { uploaded: true, path: p.id });
        }
      }
    }

    // תמונה שעוד לא הועלתה – לא שולחים את פרטיה עד שהקובץ עצמו בשרת
    const ready = dirty.filter((r) => kind !== 'photos' || r.deleted || r.uploaded);
    for (let i = 0; i < ready.length; i += 200) {
      const chunk = ready.slice(i, i + 200);
      await call('records', { method: 'POST', ...json({ rows: chunk.map((r) => toRow(kind, r)) }) });
      // מסמנים "נשלח" רק אם הרשומה לא השתנתה בזמן השליחה
      for (const r of chunk) await store.patchLocal(kind, r.id, { dirty: 0 }, r.updatedAt);
    }
  }
}

async function pull() {
  const changed = new Set();
  let cursor = Number(await db.getMeta('serverCursor')) || 0;
  for (;;) {
    const { rows } = await (await call(`records?since=${cursor}&limit=${PAGE}`)).json();
    for (const row of rows) {
      if (!db.KINDS.includes(row.kind)) continue;
      const rec = { ...(row.data || {}), id: row.id, updatedAt: row.updated_at, deleted: !!row.deleted };
      if (await store.applyRemote(row.kind, rec)) changed.add(row.kind);
    }
    if (rows.length) {
      cursor = rows[rows.length - 1].seq;
      await db.setMeta('serverCursor', cursor);
    }
    if (rows.length < PAGE) break;
  }
  return changed;
}

async function downloadPhoto(p) {
  if (!isLoggedIn() || !navigator.onLine || !p.path) return null;
  const r = await call(`photos/${p.id}`);
  return r.blob();
}
