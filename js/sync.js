// סנכרון לענן (Supabase) – בלי ספריות חיצוניות, דרך ה-REST API.
// עיקרון: הכל נשמר קודם במכשיר; כשיש חיבור – שולחים את מה שממתין ומושכים שינויים.
import * as db from './db.js';
import * as store from './store.js';

const BUCKET = 'photos';
const PAGE = 500;

let cfg = null;      // { url, key }
let session = null;  // { access_token, refresh_token, expires_at, user: { id, email } }

export const status = { state: 'off', lastSync: null, error: null, pending: 0, unreachable: false };
const subs = new Set();
export function onStatus(fn) { subs.add(fn); fn(status); return () => subs.delete(fn); }
function publish(patch) {
  Object.assign(status, patch);
  for (const fn of subs) { try { fn(status); } catch (e) { console.error(e); } }
}

class OfflineError extends Error {}

export const isConfigured = () => !!(cfg?.url && cfg?.key);
export const isLoggedIn = () => !!session?.refresh_token;
export const getConfig = () => ({ url: cfg?.url || '', key: cfg?.key || '' });
export const currentUser = () => session?.user || null;

function baseState() {
  if (!isConfigured()) return 'off';
  if (!isLoggedIn()) return 'logged-out';
  if (!navigator.onLine || status.unreachable) return 'offline';
  return status.error ? 'error' : 'ok';
}
export function refreshState() { publish({ state: baseState() }); }

export async function init() {
  cfg = (await db.getMeta('cloud')) || null;
  session = (await db.getMeta('session')) || null;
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

export async function configure(url, key) {
  url = String(url || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  key = String(key || '').trim();
  if (url && !/^https:\/\/[^\s]+$/.test(url)) throw new Error('כתובת הפרויקט צריכה להתחיל ב-https://');
  const changed = url !== cfg?.url;
  cfg = { url, key };
  await db.setMeta('cloud', cfg);
  if (changed) { // פרויקט אחר – מתחילים מחדש
    session = null;
    await db.setMeta('session', null);
    await db.setMeta('pullCursor', null);
  }
  publish({ error: null, state: baseState() });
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

function authMessage(j) {
  const m = String(j.error_description || j.msg || j.message || j.error || '');
  if (/invalid login credentials|invalid_grant/i.test(m)) return 'אימייל או סיסמה שגויים';
  if (/email not confirmed/i.test(m)) return 'כתובת האימייל עוד לא אומתה (ראו הוראות ההתקנה)';
  if (/api key/i.test(m)) return 'המפתח (API key) של הפרויקט שגוי';
  return m || 'שגיאת התחברות';
}

async function authCall(path, body) {
  const r = await http(`${cfg.url}/auth/v1/${path}`, {
    method: 'POST',
    headers: { apikey: cfg.key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = new Error(authMessage(j));
    e.status = r.status;
    throw e;
  }
  return j;
}

async function setSession(j) {
  session = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: j.expires_at || Math.floor(Date.now() / 1000) + (j.expires_in || 3600),
    user: { id: j.user?.id || session?.user?.id, email: j.user?.email || session?.user?.email },
  };
  await db.setMeta('session', session);
}

export async function signIn(email, password) {
  if (!isConfigured()) throw new Error('יש להגדיר קודם את כתובת הפרויקט ואת המפתח');
  const j = await authCall('token?grant_type=password', { email: String(email).trim(), password });
  const prevUser = await db.getMeta('syncUser');
  if (prevUser && prevUser !== j.user?.id) await db.setMeta('pullCursor', null);
  await db.setMeta('syncUser', j.user?.id);
  await setSession(j);
  publish({ error: null, state: baseState() });
  syncNow();
}

export async function signOut() {
  session = null;
  await db.setMeta('session', null);
  publish({ error: null, state: baseState() });
}

async function accessToken() {
  if (!session) throw new Error('לא מחוברים לענן');
  if (Date.now() / 1000 > (session.expires_at || 0) - 60) {
    try {
      await setSession(await authCall('token?grant_type=refresh_token', { refresh_token: session.refresh_token }));
    } catch (e) {
      if (e instanceof OfflineError) throw e;
      if (e.status >= 400 && e.status < 500) {
        await signOut();
        throw new Error('פג תוקף ההתחברות – יש להתחבר מחדש בהגדרות');
      }
      throw e;
    }
  }
  return session.access_token;
}

async function api(path, opts = {}) {
  const token = await accessToken();
  const r = await http(cfg.url + path, {
    ...opts,
    headers: { apikey: cfg.key, Authorization: `Bearer ${token}`, ...(opts.headers || {}) },
  });
  if (!r.ok) {
    const t = await r.text().catch(() => '');
    let msg = `שגיאת שרת ${r.status}`;
    if (r.status === 404 && path.startsWith('/rest/')) msg = 'טבלת הנתונים לא נמצאה בענן – האם הורץ הקובץ setup.sql?';
    else if (r.status === 401 || r.status === 403) msg = `אין הרשאה (${r.status}) – בדקו את המפתח ואת הרשאות הטבלה`;
    const e = new Error(`${msg}${t ? ': ' + t.slice(0, 160) : ''}`);
    e.status = r.status;
    throw e;
  }
  return r;
}

export async function testConnection() {
  await api('/rest/v1/records?select=id&limit=1');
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
  if (!isConfigured() || !isLoggedIn()) { refreshState(); return; }
  if (!navigator.onLine) { refreshState(); return; }
  publish({ state: 'syncing' });
  try {
    await push();
    const changed = await pull();
    const now = new Date().toISOString();
    await db.setMeta('lastSync', now);
    publish({ lastSync: now, error: null, unreachable: false });
    for (const k of changed) store.emit(k);
  } catch (e) {
    console.warn('sync failed', e);
    if (e instanceof OfflineError) publish({ unreachable: true });
    else publish({ error: e.message });
  }
  await refreshPending();
  refreshState();
}

function toRow(kind, r) {
  const { dirty: _dirty, ...data } = r;
  return { id: r.id, kind, data, updated_at: r.updatedAt, deleted: !!r.deleted };
}

async function push() {
  const userId = session.user.id;
  for (const kind of db.KINDS) {
    const dirty = (await db.getAll(kind)).filter((r) => r.dirty);
    if (!dirty.length) continue;

    if (kind === 'photos') {
      for (const p of dirty) {
        if (p.deleted) {
          if (p.path) {
            await api(`/storage/v1/object/${BUCKET}/${p.path}`, { method: 'DELETE' }).catch((e) => {
              if (e instanceof OfflineError) throw e; // תמונה שכבר לא קיימת – לא נורא
            });
          }
          continue;
        }
        if (!p.uploaded) {
          const blob = await db.getBlob(p.id);
          if (!blob) continue;
          const path = `${userId}/${p.id}.jpg`;
          await api(`/storage/v1/object/${BUCKET}/${path}`, {
            method: 'POST',
            headers: { 'Content-Type': blob.type || 'image/jpeg', 'x-upsert': 'true' },
            body: blob,
          });
          p.uploaded = true;
          p.path = path;
          await store.patchLocal('photos', p.id, { uploaded: true, path });
        }
      }
    }

    // תמונה שעוד לא הועלתה – לא שולחים את פרטיה עד שהקובץ עצמו בענן
    const ready = dirty.filter((r) => kind !== 'photos' || r.deleted || r.uploaded);
    for (let i = 0; i < ready.length; i += 200) {
      const chunk = ready.slice(i, i + 200);
      await api('/rest/v1/records?on_conflict=id', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
        body: JSON.stringify(chunk.map((r) => toRow(kind, r))),
      });
      // מסמנים "נשלח" רק אם הרשומה לא השתנתה בזמן השליחה
      for (const r of chunk) await store.patchLocal(kind, r.id, { dirty: 0 }, r.updatedAt);
    }
  }
}

async function pull() {
  const changed = new Set();
  let cursor = (await db.getMeta('pullCursor')) || '1970-01-01T00:00:00Z';
  for (;;) {
    const r = await api(
      `/rest/v1/records?select=id,kind,data,updated_at,deleted,server_ts` +
      `&server_ts=gt.${encodeURIComponent(cursor)}&order=server_ts.asc&limit=${PAGE}`,
    );
    const rows = await r.json();
    for (const row of rows) {
      if (!db.KINDS.includes(row.kind)) continue;
      const rec = { ...(row.data || {}), id: row.id, updatedAt: row.updated_at, deleted: !!row.deleted };
      if (await store.applyRemote(row.kind, rec)) changed.add(row.kind);
    }
    if (rows.length) {
      cursor = rows[rows.length - 1].server_ts;
      await db.setMeta('pullCursor', cursor);
    }
    if (rows.length < PAGE) break;
  }
  return changed;
}

async function downloadPhoto(p) {
  if (!isConfigured() || !isLoggedIn() || !navigator.onLine || !p.path) return null;
  const r = await api(`/storage/v1/object/authenticated/${BUCKET}/${p.path}`);
  return r.blob();
}
