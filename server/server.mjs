// שרת האפליקציה: מגיש את קבצי האפליקציה ומספק API קטן לסנכרון. בלי תלויות חיצוניות.
//
// הרצה: node server/server.mjs  (ברירת מחדל: פורט 8080, נתונים בתיקייה data/)
// משתני סביבה:
//   APP_USERS  – המשתמשות: "email:password", כמה משתמשות מופרדות בפסיק או בשורה חדשה.
//   DATA_DIR   – תיקיית הנתונים (מסד SQLite + תמונות). בקונטיינר: /data, שחייבת להיות Persistent Storage.
//   PORT       – פורט ההאזנה.
//   STATIC_DIR – תיקיית קבצי האפליקציה (ברירת מחדל: תיקיית הפרויקט).
//   APP_SECRET – אופציונלי: מפתח לחתימת ההתחברויות. אם חסר, נוצר אחד ונשמר ב-DATA_DIR.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(process.env.STATIC_DIR || path.join(HERE, '..'));
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(HERE, '..', 'data'));
const PHOTOS_DIR = path.join(DATA_DIR, 'photos');
const PORT = Number(process.env.PORT || process.argv[2]) || 8080;

const TOKEN_DAYS = 180;
const MAX_JSON = 20 * 1024 * 1024;
const MAX_PHOTO = 15 * 1024 * 1024;
const KINDS = new Set(['gardens', 'visits', 'tasks', 'photos']);
const ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

// ---------- משתמשות ----------

function parseUsers(s) {
  const users = new Map();
  for (const part of String(s || '').split(/[\n,]+/)) {
    const t = part.trim();
    if (!t) continue;
    const i = t.indexOf(':');
    if (i < 1 || i === t.length - 1) { console.warn('APP_USERS: רשומה לא תקינה (צריך email:password) – דילוג'); continue; }
    users.set(t.slice(0, i).trim().toLowerCase(), t.slice(i + 1));
  }
  return users;
}
const USERS = parseUsers(process.env.APP_USERS);

// ---------- אחסון ----------

fs.mkdirSync(PHOTOS_DIR, { recursive: true });

function readOrCreate(file, make) {
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { /* נוצר בהמשך */ }
  const v = make();
  fs.writeFileSync(file, v, { mode: 0o600 });
  return v;
}
const SECRET = process.env.APP_SECRET || readOrCreate(path.join(DATA_DIR, 'secret'), () => crypto.randomBytes(32).toString('hex'));
// מזהה של מאגר הנתונים: אם הוא משתנה (המאגר נמחק), הטאבלטים שולחים שוב את כל מה שיש אצלם.
const STORE_ID = readOrCreate(path.join(DATA_DIR, 'store-id'), () => crypto.randomUUID());

const db = new DatabaseSync(path.join(DATA_DIR, 'gardens.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA synchronous = NORMAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS records (
    id          TEXT PRIMARY KEY,
    user        TEXT NOT NULL,
    kind        TEXT NOT NULL,
    data        TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    deleted     INTEGER NOT NULL DEFAULT 0,
    seq         INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS records_user_seq ON records (user, seq);
`);
const q = {
  maxSeq: db.prepare('SELECT COALESCE(MAX(seq), 0) AS m FROM records'),
  get: db.prepare('SELECT user, updated_at FROM records WHERE id = ?'),
  insert: db.prepare('INSERT INTO records (id, user, kind, data, updated_at, deleted, seq) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  update: db.prepare('UPDATE records SET kind = ?, data = ?, updated_at = ?, deleted = ?, seq = ? WHERE id = ?'),
  touch: db.prepare('UPDATE records SET seq = ? WHERE id = ?'),
  since: db.prepare('SELECT id, kind, data, updated_at, deleted, seq FROM records WHERE user = ? AND seq > ? ORDER BY seq LIMIT ?'),
};
let seq = Number(q.maxSeq.get().m);

/** האם תיקיית הנתונים היא כונן נפרד (Persistent Storage)? null = לא ידוע (לא לינוקס). */
function isPersistent() {
  try {
    const mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8');
    return mounts.split('\n').some((l) => l.split(' ')[4] === DATA_DIR);
  } catch {
    return null;
  }
}
const PERSISTENT = isPersistent();

// ---------- התחברות ----------

const hmac = (s) => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest();
const sameText = (a, b) => crypto.timingSafeEqual(sha(a), sha(b));
// חלק מהטוקן שתלוי בסיסמה: שינוי הסיסמה ב-Coolify מנתק את כל המכשירים.
const pwTag = (pw) => hmac('pw:' + pw).slice(0, 16);

function issueToken(user) {
  const exp = Math.floor(Date.now() / 1000) + TOKEN_DAYS * 86400;
  const body = Buffer.from(JSON.stringify({ u: user, p: pwTag(USERS.get(user)), exp })).toString('base64url');
  return { token: `${body}.${hmac(body)}`, expires_at: exp, user: { id: user, email: user } };
}

function verifyToken(header) {
  const m = /^Bearer (.+)$/.exec(header || '');
  if (!m) return null;
  const [body, sig] = m[1].split('.');
  if (!body || !sig || !sameText(sig, hmac(body))) return null;
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (!p || typeof p.u !== 'string' || !(p.exp > Date.now() / 1000)) return null;
  const pw = USERS.get(p.u);
  if (pw === undefined || p.p !== pwTag(pw)) return null;
  return p.u;
}

// הגבלת ניסיונות: 10 כישלונות ברבע שעה נועלים את המשתמשת לרבע שעה.
const failures = new Map();
const LOCK_MS = 15 * 60 * 1000;
function lockedOut(user) {
  const f = failures.get(user);
  return !!f && f.count >= 10 && Date.now() - f.first < LOCK_MS;
}
function noteFailure(user) {
  const now = Date.now();
  for (const [k, v] of failures) if (now - v.first > LOCK_MS) failures.delete(k);
  const f = failures.get(user) || { count: 0, first: now };
  f.count++;
  failures.set(user, f);
}

// ---------- עזרי HTTP ----------

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

function send(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new HttpError(413, 'הקובץ גדול מדי')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJson(req) {
  try { return JSON.parse((await readBody(req, MAX_JSON)).toString('utf8')); } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'בקשה לא תקינה');
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- API ----------

function userPhotoDir(user) {
  return path.join(PHOTOS_DIR, crypto.createHash('sha256').update(user).digest('hex').slice(0, 24));
}

function upsertRows(user, rows) {
  if (!Array.isArray(rows)) throw new HttpError(400, 'בקשה לא תקינה');
  let skipped = 0;
  db.exec('BEGIN');
  try {
    for (const r of rows) {
      const t = Date.parse(r?.updated_at);
      if (!r || !ID_RE.test(r.id) || !KINDS.has(r.kind) || !r.data || typeof r.data !== 'object' || !t) {
        throw new HttpError(400, 'רשומה לא תקינה');
      }
      const updatedAt = new Date(t).toISOString();
      const old = q.get.get(r.id);
      if (old && old.user !== user) { skipped++; continue; }
      seq++;
      if (!old) q.insert.run(r.id, user, r.kind, JSON.stringify(r.data), updatedAt, r.deleted ? 1 : 0, seq);
      else if (t >= Date.parse(old.updated_at)) q.update.run(r.kind, JSON.stringify(r.data), updatedAt, r.deleted ? 1 : 0, seq, r.id);
      else q.touch.run(seq, r.id); // הגרסה בשרת חדשה יותר: היא נשארת, והמכשיר ימשוך אותה
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    seq = Number(q.maxSeq.get().m);
    throw e;
  }
  return skipped;
}

async function handleApi(req, res, p, url) {
  if (p === '/api/health' && req.method === 'GET') return send(res, 200, { ok: true });

  if (p === '/api/login' && req.method === 'POST') {
    const { email, password } = await readJson(req);
    const user = String(email || '').trim().toLowerCase();
    if (!USERS.size) throw new HttpError(503, 'לא הוגדרו משתמשות בשרת (APP_USERS ב-Coolify)');
    if (lockedOut(user)) throw new HttpError(429, 'יותר מדי ניסיונות שגויים. אפשר לנסות שוב בעוד רבע שעה.');
    const pw = USERS.get(user);
    if (pw === undefined || !sameText(String(password || ''), pw)) {
      noteFailure(user);
      console.warn(`login failed: ${user}`);
      await sleep(500);
      throw new HttpError(401, 'אימייל או סיסמה שגויים');
    }
    failures.delete(user);
    console.log(`login: ${user}`);
    return send(res, 200, issueToken(user));
  }

  const user = verifyToken(req.headers.authorization);
  if (!user) throw new HttpError(401, 'יש להתחבר מחדש');

  if (p === '/api/refresh' && req.method === 'POST') return send(res, 200, issueToken(user));
  if (p === '/api/info' && req.method === 'GET') return send(res, 200, { store: STORE_ID, persistent: PERSISTENT });

  if (p === '/api/records') {
    if (req.method === 'GET') {
      const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
      const limit = Math.min(1000, Math.max(1, Number(url.searchParams.get('limit')) || 500));
      const rows = q.since.all(user, since, limit).map((r) => ({
        id: r.id, kind: r.kind, data: JSON.parse(r.data), updated_at: r.updated_at, deleted: !!r.deleted, seq: Number(r.seq),
      }));
      return send(res, 200, { rows });
    }
    if (req.method === 'POST') {
      const { rows } = await readJson(req);
      return send(res, 200, { ok: true, skipped: upsertRows(user, rows) });
    }
  }

  const pm = /^\/api\/photos\/([^/]+)$/.exec(p);
  if (pm) {
    if (!ID_RE.test(pm[1])) throw new HttpError(400, 'מזהה תמונה לא תקין');
    const dir = userPhotoDir(user);
    const file = path.join(dir, pm[1] + '.jpg');
    if (req.method === 'PUT') {
      const data = await readBody(req, MAX_PHOTO);
      if (!data.length) throw new HttpError(400, 'תמונה ריקה');
      await fsp.mkdir(dir, { recursive: true });
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      await fsp.writeFile(tmp, data);
      await fsp.rename(tmp, file);
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET') {
      let data;
      try { data = await fsp.readFile(file); } catch { throw new HttpError(404, 'התמונה לא נמצאה בשרת'); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': data.length, 'Cache-Control': 'private, no-store' });
      return res.end(data);
    }
    if (req.method === 'DELETE') {
      await fsp.unlink(file).catch((e) => { if (e.code !== 'ENOENT') throw e; });
      return send(res, 200, { ok: true });
    }
  }

  throw new HttpError(404, 'לא נמצא');
}

// ---------- קבצי האפליקציה ----------

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};
// רק קבצי האפליקציה מוגשים – לא קוד השרת, לא תיקיית הנתונים ולא שום דבר אחר בפרויקט.
const STATIC_FILES = new Set(['index.html', 'manifest.webmanifest', 'sw.js']);
const STATIC_DIRS = ['css/', 'js/', 'icons/'];

function staticFile(p) {
  const rel = p === '/' ? 'index.html' : p.slice(1);
  if (rel.includes('..') || rel.includes('\\') || rel.includes('\0')) return null;
  if (!STATIC_FILES.has(rel) && !STATIC_DIRS.some((d) => rel.startsWith(d))) return null;
  return path.join(ROOT, rel);
}

async function serveStatic(req, res, p) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'שיטה לא נתמכת');
  let file = staticFile(p);
  let data = file && (await fsp.readFile(file).catch(() => null));
  if (!data && /text\/html/.test(req.headers.accept || '')) { // כתובת לא מוכרת – פותחים את האפליקציה
    file = path.join(ROOT, 'index.html');
    data = await fsp.readFile(file).catch(() => null);
  }
  if (!data) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('not found'); return; }

  const ext = path.extname(file);
  const type = TYPES[ext] || 'application/octet-stream';
  const etag = '"' + crypto.createHash('sha1').update(data).digest('base64url') + '"';
  const headers = {
    'Content-Type': type,
    'Cache-Control': ext === '.png' || ext === '.svg' ? 'public, max-age=604800' : 'no-cache',
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    Vary: 'Accept-Encoding',
  };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); res.end(); return; }
  if (/^(text|application)\//.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] || '')) {
    data = zlib.gzipSync(data);
    headers['Content-Encoding'] = 'gzip';
  }
  headers['Content-Length'] = data.length;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : data);
}

// ---------- שרת ----------

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { throw new HttpError(400, 'כתובת לא תקינה'); }
    if (p.startsWith('/api/')) await handleApi(req, res, p, url);
    else await serveStatic(req, res, p);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status === 500) console.error(e);
    if (!res.headersSent) send(res, status, { message: status === 500 ? 'שגיאה בשרת' : e.message });
    else res.end();
  }
});

server.listen(PORT, () => {
  console.log(`ביקורי גנים: http://localhost:${PORT}`);
  console.log(`נתונים: ${DATA_DIR} · משתמשות: ${USERS.size}`);
  if (!USERS.size) console.warn('אזהרה: APP_USERS לא הוגדר – אי אפשר להתחבר ולסנכרן.');
  if (PERSISTENT === false) console.warn(`אזהרה: ${DATA_DIR} אינה Persistent Storage – הנתונים יימחקו בפריסה הבאה!`);
});

function shutdown() {
  server.close();
  try { db.close(); } catch { /* כבר סגור */ }
  process.exit(0);
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
