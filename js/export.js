// ייצוא לאקסל: גיליון ביקורים, גיליון גנים וגיליון משימות.
import { state, visitPhotos, gardenStats } from './store.js';
import { ALL_GARDEN_FIELDS, VISIT_TEXT_FIELDS } from './model.js';
import { xlsxBlob } from './xlsx.js';
import { saveFile, safeFileName, fmtDate, todayISO } from './util.js';

const STATUS = { draft: 'טיוטה', done: 'הושלם' };
const bullets = (arr) => arr.map((s) => '• ' + s).join('\n');

function visitsSheet(visits) {
  const tasks = [...state.tasks.values()];
  const columns = [
    { header: 'תאריך ביקור', type: 'date', width: 12 },
    { header: 'שם הגן', width: 22 },
    { header: 'סמל הגן', width: 10 },
    { header: 'יישוב', width: 12 },
    { header: 'בעלות', width: 16 },
    { header: 'רכזת גנים', width: 16 },
    { header: 'שם הגננת', width: 16 },
    { header: "מס' ילדים", type: 'number', width: 9 },
    ...VISIT_TEXT_FIELDS.map((f) => ({ header: f.label, type: 'long', width: 42 })),
    { header: 'משימות להמשך', type: 'long', width: 32 },
    { header: 'משימות שבוצעו בביקור', type: 'long', width: 30 },
    { header: "מס' תמונות", type: 'number', width: 9 },
    { header: 'סטטוס', width: 9 },
  ];
  const rows = visits.map((v) => {
    const g = state.gardens.get(v.gardenId) || {};
    return [
      v.date, g.name, g.code, g.city, g.ownerName, g.coordName, v.teacherName, v.childrenCount,
      ...VISIT_TEXT_FIELDS.map((f) => v[f.key]),
      bullets(tasks.filter((t) => t.visitId === v.id).map((t) => t.text + (t.done ? ' (בוצע)' : ''))),
      bullets(tasks.filter((t) => t.doneVisitId === v.id).map((t) => t.text)),
      visitPhotos(v.id).length,
      STATUS[v.status] || '',
    ];
  });
  return { name: 'ביקורים', columns, rows };
}

function gardensSheet(gardens) {
  const stats = gardenStats();
  const columns = [
    ...ALL_GARDEN_FIELDS.map((f) => ({ header: f.xl, width: f.key === 'name' ? 22 : f.type === 'email' ? 24 : 14 })),
    { header: 'ביקור אחרון', type: 'date', width: 12 },
    { header: "מס' ביקורים", type: 'number', width: 10 },
    { header: 'משימות פתוחות', type: 'long', width: 36 },
  ];
  const rows = gardens.map((g) => {
    const s = stats.get(g.id) || {};
    const open = [...state.tasks.values()].filter((t) => t.gardenId === g.id && !t.done).map((t) => t.text);
    return [...ALL_GARDEN_FIELDS.map((f) => g[f.key]), s.last, s.count || 0, bullets(open)];
  });
  return { name: 'גנים', columns, rows };
}

function tasksSheet(gardenIds) {
  const columns = [
    { header: 'שם הגן', width: 22 },
    { header: 'משימה', type: 'long', width: 50 },
    { header: 'נקבעה בביקור', type: 'date', width: 13 },
    { header: 'סטטוס', width: 10 },
    { header: 'תאריך ביצוע', type: 'date', width: 13 },
  ];
  const rows = [...state.tasks.values()]
    .filter((t) => gardenIds.has(t.gardenId))
    .sort((a, b) => Number(a.done) - Number(b.done) || (a.createdAt || '').localeCompare(b.createdAt || ''))
    .map((t) => [
      state.gardens.get(t.gardenId)?.name,
      t.text,
      state.visits.get(t.visitId)?.date || (t.createdAt || '').slice(0, 10),
      t.done ? 'בוצעה' : 'פתוחה',
      t.done ? (state.visits.get(t.doneVisitId)?.date || (t.doneAt || '').slice(0, 10)) : '',
    ]);
  return { name: 'משימות', columns, rows };
}

const byDateDesc = (a, b) => (b.date || '').localeCompare(a.date || '');
const byName = (a, b) => (a.name || '').localeCompare(b.name || '', 'he');

/** ייצוא רשימת ביקורים (למשל לפי סינון במסך הביקורים) */
export function exportVisits(visits, label = 'כל הביקורים') {
  const list = [...visits].sort(byDateDesc);
  const ids = new Set(list.map((v) => v.gardenId));
  const gardens = [...ids].map((id) => state.gardens.get(id)).filter(Boolean).sort(byName);
  const blob = xlsxBlob([visitsSheet(list), gardensSheet(gardens), tasksSheet(ids)]);
  return saveFile(blob, safeFileName(`ביקורי גנים - ${label} - ${fmtDate(todayISO(), '.')}.xlsx`));
}

/** ייצוא רשימת גנים (למשל לפי סינון במסך הגנים) כולל כל הביקורים שלהם */
export function exportGardens(gardens, label = 'כל הגנים') {
  const list = [...gardens].sort(byName);
  const ids = new Set(list.map((g) => g.id));
  const visits = [...state.visits.values()].filter((v) => ids.has(v.gardenId)).sort(byDateDesc);
  const blob = xlsxBlob([gardensSheet(list), visitsSheet(visits), tasksSheet(ids)]);
  return saveFile(blob, safeFileName(`גנים - ${label} - ${fmtDate(todayISO(), '.')}.xlsx`));
}
