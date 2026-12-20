// מצב האפליקציה בזיכרון + פעולות שמירה. כל שינוי נכתב ל-IndexedDB ומסומן "ממתין לסנכרון".
import * as db from './db.js';
import { uid } from './util.js';

export const KINDS = db.KINDS;

export const state = {
  gardens: new Map(),
  visits: new Map(),
  tasks: new Map(),
  photos: new Map(),
  settings: { overdueMonths: 3 },
};

const listeners = new Set();
export function onChange(fn) { listeners.add(fn); return () => listeners.delete(fn); }
export function emit(kind) {
  for (const fn of listeners) {
    try { fn(kind); } catch (e) { console.error(e); }
  }
}

let afterWrite = () => {};
export function setAfterWrite(fn) { afterWrite = fn; }

let photoFetcher = null;
export function setPhotoFetcher(fn) { photoFetcher = fn; }

export async function load() {
  for (const k of KINDS) {
    const all = await db.getAll(k);
    state[k] = new Map(all.filter((r) => !r.deleted).map((r) => [r.id, r]));
  }
  const s = await db.getMeta('settings');
  if (s) Object.assign(state.settings, s);
}

export async function saveSettings(patch) {
  Object.assign(state.settings, patch);
  await db.setMeta('settings', { ...state.settings });
  emit('settings');
}

/** שמירה של רשומה (חדשה או קיימת). מחזיר את הרשומה. */
export async function save(kind, rec) {
  const now = new Date().toISOString();
  rec.id ||= uid();
  rec.createdAt ||= now;
  rec.updatedAt = now;
  rec.deleted = false;
  rec.dirty = 1;
  await db.put(kind, { ...rec });
  state[kind].set(rec.id, rec);
  emit(kind);
  afterWrite();
  return rec;
}

async function markDeleted(kind, id) {
  const rec = state[kind].get(id) || (await db.get(kind, id));
  if (!rec) return;
  rec.deleted = true;
  rec.updatedAt = new Date().toISOString();
  rec.dirty = 1;
  await db.put(kind, { ...rec });
  state[kind].delete(id);
  if (kind === 'photos') await db.deleteBlob(id).catch(() => {});
}

export async function remove(kind, id) {
  await markDeleted(kind, id);
  emit(kind);
  afterWrite();
}

export async function removeVisit(id) {
  for (const p of visitPhotos(id)) await markDeleted('photos', p.id);
  for (const t of [...state.tasks.values()]) {
    if (t.visitId === id) await markDeleted('tasks', t.id);
    else if (t.doneVisitId === id) {
      Object.assign(t, { done: false, doneAt: null, doneVisitId: null, updatedAt: new Date().toISOString(), dirty: 1 });
      await db.put('tasks', { ...t });
    }
  }
  await markDeleted('visits', id);
  ['photos', 'tasks', 'visits'].forEach(emit);
  afterWrite();
}

export async function removeGarden(id) {
  for (const v of gardenVisits(id)) {
    for (const p of visitPhotos(v.id)) await markDeleted('photos', p.id);
    await markDeleted('visits', v.id);
  }
  for (const t of gardenTasks(id)) await markDeleted('tasks', t.id);
  await markDeleted('gardens', id);
  KINDS.forEach(emit);
  afterWrite();
}

/** עדכון מקומי בלי לשנות זמן עדכון (משמש את הסנכרון) */
export async function patchLocal(kind, id, patch, ifUpdatedAt) {
  const rec = await db.get(kind, id);
  if (!rec) return false;
  if (ifUpdatedAt !== undefined && rec.updatedAt !== ifUpdatedAt) return false;
  Object.assign(rec, patch);
  await db.put(kind, rec);
  const mem = state[kind].get(id);
  if (mem) Object.assign(mem, patch);
  return true;
}

/** קליטת רשומה מהענן. השינוי המאוחר יותר מנצח. מחזיר true אם משהו השתנה. */
export async function applyRemote(kind, remote) {
  const local = await db.get(kind, remote.id);
  const tRemote = Date.parse(remote.updatedAt) || 0;
  if (local) {
    const tLocal = Date.parse(local.updatedAt) || 0;
    if (local.dirty && tLocal >= tRemote) return false; // השינוי המקומי חדש יותר – הוא יישלח
    if (!local.dirty && tLocal === tRemote && !!local.deleted === !!remote.deleted) return false;
  }
  const rec = { ...remote, dirty: 0 };
  if (kind === 'photos' && !rec.deleted) rec.uploaded = true;
  await db.put(kind, rec);
  if (rec.deleted) {
    state[kind].delete(rec.id);
    if (kind === 'photos') await db.deleteBlob(rec.id).catch(() => {});
  } else {
    state[kind].set(rec.id, rec);
  }
  return true;
}

// ---------- שאילתות ----------

const byDateDesc = (a, b) =>
  (b.date || '').localeCompare(a.date || '') || (b.createdAt || '').localeCompare(a.createdAt || '');
const byCreated = (a, b) => (a.createdAt || '').localeCompare(b.createdAt || '');

export function gardenVisits(gid) {
  return [...state.visits.values()].filter((v) => v.gardenId === gid).sort(byDateDesc);
}

export function gardenTasks(gid) {
  return [...state.tasks.values()].filter((t) => t.gardenId === gid).sort(byCreated);
}

export function visitPhotos(vid) {
  return [...state.photos.values()].filter((p) => p.visitId === vid).sort(byCreated);
}

export function previousVisit(v) {
  return gardenVisits(v.gardenId).find(
    (x) => x.id !== v.id && ((x.date || '') < (v.date || '') || (x.date === v.date && (x.createdAt || '') < (v.createdAt || ''))),
  );
}

/** סטטיסטיקה לכל גן: ביקור אחרון, מספר ביקורים, משימות פתוחות, טיוטה */
export function gardenStats() {
  const m = new Map();
  for (const g of state.gardens.values()) m.set(g.id, { last: null, count: 0, open: 0, draft: null });
  for (const v of state.visits.values()) {
    const s = m.get(v.gardenId);
    if (!s) continue;
    s.count++;
    if (v.date && (!s.last || v.date > s.last)) s.last = v.date;
    if (v.status === 'draft') s.draft = v;
  }
  for (const t of state.tasks.values()) {
    const s = m.get(t.gardenId);
    if (s && !t.done) s.open++;
  }
  return m;
}

export function openTasksCount() {
  let n = 0;
  for (const t of state.tasks.values()) if (!t.done && state.gardens.has(t.gardenId)) n++;
  return n;
}

export function distinctValues(key) {
  const set = new Set();
  for (const g of state.gardens.values()) if (g[key]?.trim()) set.add(g[key].trim());
  return [...set].sort((a, b) => a.localeCompare(b, 'he'));
}

// ---------- תמונות ----------

export async function addPhoto(visit, blob, width, height) {
  const id = uid();
  await db.putBlob(id, blob);
  return save('photos', { id, visitId: visit.id, gardenId: visit.gardenId, width, height, uploaded: false, path: null });
}

export async function photoBlob(p) {
  let b = await db.getBlob(p.id);
  if (!b && p.uploaded && photoFetcher) {
    try {
      b = await photoFetcher(p);
      if (b) await db.putBlob(p.id, b);
    } catch (e) {
      console.warn('photo download failed', e);
    }
  }
  return b || null;
}
