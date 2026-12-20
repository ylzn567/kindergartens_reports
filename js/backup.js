// גיבוי לקובץ ושחזור – שכבת ביטחון נוספת מעבר לענן.
import * as db from './db.js';
import * as store from './store.js';
import { state, KINDS } from './store.js';
import { saveFile, todayISO, fmtDate } from './util.js';

const toDataURL = (blob) => new Promise((res, rej) => {
  const r = new FileReader();
  r.onload = () => res(r.result);
  r.onerror = () => rej(r.error);
  r.readAsDataURL(blob);
});

const fromDataURL = async (url) => (await fetch(url)).blob();

export async function exportBackup(includePhotos = true) {
  const out = { app: 'gan-visits', version: 1, exportedAt: new Date().toISOString() };
  for (const k of KINDS) out[k] = [...state[k].values()].map(({ dirty: _d, ...r }) => r);
  if (includePhotos) {
    out.blobs = {};
    for (const p of state.photos.values()) {
      const b = await db.getBlob(p.id);
      if (b) out.blobs[p.id] = await toDataURL(b);
    }
  }
  await saveFile(new Blob([JSON.stringify(out)], { type: 'application/json' }), `גיבוי ביקורי גנים ${fmtDate(todayISO(), '.')}.json`);
}

/** שחזור: מוסיף רשומות חסרות ומעדכן רשומות שבגיבוי חדשות יותר. לא מוחק כלום. */
export async function importBackup(file) {
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Error('הקובץ אינו קובץ גיבוי תקין'); }
  if (data?.app !== 'gan-visits') throw new Error('הקובץ אינו גיבוי של אפליקציית ביקורי גנים');
  let added = 0, updated = 0;
  for (const k of KINDS) {
    for (const r of data[k] || []) {
      if (!r?.id) continue;
      const local = await db.get(k, r.id);
      if (!local) added++;
      else if ((Date.parse(r.updatedAt) || 0) > (Date.parse(local.updatedAt) || 0)) updated++;
      else continue;
      if (k === 'photos' && data.blobs?.[r.id]) await db.putBlob(r.id, await fromDataURL(data.blobs[r.id]));
      await db.put(k, { ...r, dirty: 1 });
    }
  }
  await store.load();
  KINDS.forEach(store.emit);
  return { added, updated };
}
