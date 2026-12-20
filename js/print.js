// הדפסה / שמירה כ-PDF (בחלון ההדפסה: "שמירה כ-PDF").
import { state, visitPhotos, gardenVisits, photoBlob } from './store.js';
import { SECTIONS, PAPER_ORDER, VISIT_TEXT_FIELDS } from './model.js';
import { esc, fmtDate, todayISO } from './util.js';

const text = (s) => esc(s || '').replace(/\n/g, '<br>');

function sectionsHtml(g) {
  return `<div class="pr-sections">${PAPER_ORDER.map((k) => {
    const s = SECTIONS[k];
    return `<div class="pr-sec"><h3>${s.title}</h3>${s.fields
      .map((f) => `<div class="pr-f"><span class="pr-l">${esc(f.label)}</span><span class="pr-v">${esc(g[f.key] || '')}</span></div>`)
      .join('')}</div>`;
  }).join('')}</div>`;
}

const foot = () => `<div class="pr-foot">הופק באפליקציית ביקורי גנים · ${fmtDate(todayISO())}</div>`;

export async function printVisit(id) {
  const v = state.visits.get(id);
  if (!v) return;
  const g = state.gardens.get(v.gardenId) || {};
  const tasks = [...state.tasks.values()];
  const newTasks = tasks.filter((t) => t.visitId === v.id);
  const doneTasks = tasks.filter((t) => t.doneVisitId === v.id);
  const photos = visitPhotos(v.id);
  const list = (arr) => `<ul>${arr.map((t) => `<li>${esc(t.text)}</li>`).join('')}</ul>`;
  const html = `<div class="pr">
    <div class="pr-title"><h1>דוח ביקור</h1><div>תאריך הביקור: <b>${fmtDate(v.date)}</b></div></div>
    ${sectionsHtml(g)}
    <h2>פרטי הביקור</h2>
    <table class="pr-table"><tr><th>שם הגננת</th><td>${esc(v.teacherName || '')}</td><th>מס' ילדים</th><td>${esc(v.childrenCount ?? '')}</td></tr></table>
    ${VISIT_TEXT_FIELDS.map((f) => `<div class="pr-block"><h3>${esc(f.label)}</h3><div class="pr-text">${text(v[f.key]) || '&nbsp;'}</div></div>`).join('')}
    ${doneTasks.length ? `<div class="pr-block"><h3>משימות שבוצעו בביקור</h3>${list(doneTasks)}</div>` : ''}
    ${newTasks.length ? `<div class="pr-block"><h3>משימות להמשך</h3>${list(newTasks)}</div>` : ''}
    ${photos.length ? `<div class="pr-block"><h3>תמונות מהביקור</h3><div class="pr-photos">${photos.map((p) => `<img data-photo="${p.id}" alt="">`).join('')}</div></div>` : ''}
    ${foot()}
  </div>`;
  await doPrint(html, false, `דוח ביקור - ${g.name || ''} - ${fmtDate(v.date, '.')}`);
}

/** דוח גן מלא – כמו טופס הנייר: פרטי הגן + טבלת כל הביקורים */
export async function printGarden(id) {
  const g = state.gardens.get(id);
  if (!g) return;
  const visits = gardenVisits(id).slice().reverse();
  const html = `<div class="pr landscape">
    <div class="pr-title"><h1>דוח ביקור</h1><div>${esc(g.name)}</div></div>
    ${sectionsHtml(g)}
    <table class="pr-grid">
      <thead><tr><th class="c-date">תאריך</th><th class="c-name">שם הגננת</th><th class="c-num">מס' ילדים</th>${VISIT_TEXT_FIELDS.map((f) => `<th>${esc(f.label)}</th>`).join('')}</tr></thead>
      <tbody>${visits.length
        ? visits.map((v) => `<tr><td>${fmtDate(v.date)}</td><td>${esc(v.teacherName || '')}</td><td>${esc(v.childrenCount ?? '')}</td>${VISIT_TEXT_FIELDS.map((f) => `<td>${text(v[f.key])}</td>`).join('')}</tr>`).join('')
        : `<tr><td colspan="${3 + VISIT_TEXT_FIELDS.length}" class="pr-empty">טרם נרשמו ביקורים</td></tr>`}</tbody>
    </table>
    ${foot()}
  </div>`;
  await doPrint(html, true, `דוח גן - ${g.name}`);
}

async function doPrint(html, landscape, title) {
  const root = document.getElementById('print-root');
  root.innerHTML = html;
  let st = document.getElementById('page-style');
  if (!st) {
    st = document.createElement('style');
    st.id = 'page-style';
    document.head.append(st);
  }
  st.textContent = `@page { size: A4 ${landscape ? 'landscape' : 'portrait'}; margin: 12mm; }`;

  const urls = [];
  await Promise.all([...root.querySelectorAll('img[data-photo]')].map(async (img) => {
    const p = state.photos.get(img.dataset.photo);
    const b = p && (await photoBlob(p));
    if (!b) { img.remove(); return; }
    const u = URL.createObjectURL(b);
    urls.push(u);
    await new Promise((res) => { img.onload = img.onerror = res; img.src = u; setTimeout(res, 5000); });
  }));

  const oldTitle = document.title;
  document.title = title; // שם הקובץ המוצע בשמירה כ-PDF
  const cleanup = () => {
    document.title = oldTitle;
    root.innerHTML = '';
    urls.forEach((u) => URL.revokeObjectURL(u));
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  window.print();
}
