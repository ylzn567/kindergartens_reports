export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function uid() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const pad = (n) => String(n).padStart(2, '0');

export function todayISO(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function fmtDate(iso, sep = '/') {
  if (!iso) return '';
  const s = String(iso);
  if (s.length > 10) return fmtDate(todayISO(new Date(s)), sep); // חותמת זמן מלאה
  const [y, m, d] = s.split('-');
  return [d, m, y].join(sep);
}

export function fmtDateTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${fmtDate(todayISO(d))} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function daysBetween(isoA, isoB = todayISO()) {
  const a = Date.parse(String(isoA).slice(0, 10) + 'T00:00:00Z');
  const b = Date.parse(String(isoB).slice(0, 10) + 'T00:00:00Z');
  return Math.round((b - a) / 86400000);
}

export function addMonths(iso, n) {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1 + n, Math.min(d, 28));
  return todayISO(dt);
}

export function relDays(iso) {
  if (!iso) return 'טרם בוקר';
  const n = daysBetween(iso);
  if (n < 0) return fmtDate(iso);
  if (n === 0) return 'היום';
  if (n === 1) return 'אתמול';
  if (n < 14) return `לפני ${n} ימים`;
  if (n < 60) return `לפני ${Math.round(n / 7)} שבועות`;
  const m = Math.round(n / 30.4);
  if (m < 12) return `לפני ${m} חודשים`;
  const y = n / 365;
  return y < 1.5 ? 'לפני כשנה' : `לפני ${Math.round(y)} שנים`;
}

/** שנת הלימודים הנוכחית (1.9 – 31.8) */
export function schoolYear(d = new Date()) {
  const y = d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1;
  return { from: `${y}-09-01`, to: `${y + 1}-08-31`, label: `${y}-${y + 1}` };
}

const FINALS = { 'ך': 'כ', 'ם': 'מ', 'ן': 'נ', 'ף': 'פ', 'ץ': 'צ' };
/** נרמול לחיפוש: בלי ניקוד, בלי גרשיים ומקפים, אותיות סופיות כרגילות */
export function norm(s) {
  return String(s ?? '')
    .toLowerCase()
    .replace(/[֑-ׇ]/g, '')
    .replace(/[ךםןףץ]/g, (c) => FINALS[c])
    .replace(/["'`׳״\-–_.,()/\\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function debounce(fn, ms) {
  let t = null;
  let lastArgs = [];
  const d = (...args) => {
    lastArgs = args;
    clearTimeout(t);
    t = setTimeout(() => { t = null; fn(...lastArgs); }, ms);
  };
  d.cancel = () => { clearTimeout(t); t = null; };
  d.flush = () => { if (t) { d.cancel(); return fn(...lastArgs); } };
  d.pending = () => t !== null;
  return d;
}

export function toast(msg, opts = {}) {
  const root = document.getElementById('toasts');
  const el = document.createElement('div');
  el.className = 'toast ' + (opts.type || '');
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if (opts.action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = opts.action;
    b.onclick = () => { el.remove(); opts.onAction?.(); };
    el.append(b);
  }
  root.append(el);
  setTimeout(() => el.remove(), opts.timeout ?? 3500);
}

function resetDialog(d) {
  d.className = '';
  d.onclick = null;
  d.returnValue = '';
}

/** דיאלוג עם כפתורים – מחזיר את ה-value של הכפתור שנלחץ ('' אם נסגר) */
export function choose(message, buttons, { title } = {}) {
  return new Promise((resolve) => {
    const d = document.getElementById('dialog');
    if (d.open) d.close();
    resetDialog(d);
    d.innerHTML = `<form method="dialog" class="dlg">
      ${title ? `<h3>${esc(title)}</h3>` : ''}
      <p>${esc(message)}</p>
      <div class="dlg-actions">${buttons
        .map((b) => `<button value="${esc(b.value)}" class="btn ${b.cls || ''}">${esc(b.label)}</button>`)
        .join('')}</div>
    </form>`;
    d.addEventListener('close', () => resolve(d.returnValue), { once: true });
    d.showModal();
  });
}

export async function confirmDialog(message, { ok = 'אישור', cancel = 'ביטול', danger = false } = {}) {
  const v = await choose(message, [
    { value: 'ok', label: ok, cls: danger ? 'danger' : 'primary' },
    { value: 'cancel', label: cancel },
  ]);
  return v === 'ok';
}

export function viewImage(url) {
  const d = document.getElementById('dialog');
  if (d.open) d.close();
  resetDialog(d);
  d.className = 'img-dlg';
  d.innerHTML = `<img src="${esc(url)}" alt="">`;
  d.onclick = () => d.close();
  d.showModal();
}

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

/** שמירת קובץ: באייפד – תפריט שיתוף (שמירה לקבצים / מייל / וואטסאפ), אחרת הורדה רגילה */
export async function saveFile(blob, filename) {
  if (isIOS() && navigator.canShare) {
    const file = new File([blob], filename, { type: blob.type });
    if (navigator.canShare({ files: [file] })) {
      try { await navigator.share({ files: [file], title: filename }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

export const safeFileName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim();

/** כיווץ תמונה מהמצלמה – עד 1600 פיקסלים, JPEG */
export async function compressImage(file, max = 1600, quality = 0.8) {
  let src, w, h, release;
  try {
    src = await createImageBitmap(file, { imageOrientation: 'from-image' });
    w = src.width; h = src.height;
    release = () => src.close?.();
  } catch {
    src = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('לא ניתן לקרוא את התמונה'));
      img.src = URL.createObjectURL(file);
    });
    w = src.naturalWidth; h = src.naturalHeight;
    release = () => URL.revokeObjectURL(src.src);
  }
  const scale = Math.min(1, max / Math.max(w, h));
  const cw = Math.round(w * scale);
  const ch = Math.round(h * scale);
  const c = document.createElement('canvas');
  c.width = cw; c.height = ch;
  c.getContext('2d').drawImage(src, 0, 0, cw, ch);
  release();
  const blob = await new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error('כיווץ התמונה נכשל'))), 'image/jpeg', quality));
  return { blob, width: cw, height: ch };
}

export const telHref = (s) => 'tel:' + String(s).replace(/[^\d+*#]/g, '');
