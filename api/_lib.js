// Shared helpers: Upstash Redis (REST), auth, utils.
import crypto from 'node:crypto';

const NS = 'nopv2:';
export const k = (s) => NS + s;

const RURL = () => process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const RTOK = () => process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;

export async function redis(...cmd) {
  const r = await fetch(RURL(), {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RTOK(), 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd.map(String)),
  });
  const j = await r.json().catch(() => ({ error: 'bad redis response ' + r.status }));
  if (j.error) throw new Error('Redis: ' + j.error);
  return j.result;
}
export async function pipe(cmds) {
  if (!cmds.length) return [];
  const r = await fetch(RURL() + '/pipeline', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + RTOK(), 'Content-Type': 'application/json' },
    body: JSON.stringify(cmds.map((c) => c.map(String))),
  });
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('Redis pipeline: ' + JSON.stringify(j).slice(0, 200));
  return j.map((x) => { if (x.error) throw new Error('Redis: ' + x.error); return x.result; });
}

// JSON hash helpers
export async function hgetJ(h, id) { const v = await redis('HGET', k(h), id); return v ? JSON.parse(v) : null; }
export async function hsetJ(h, id, obj) { await redis('HSET', k(h), id, JSON.stringify(obj)); return obj; }
export async function hallJ(h) {
  const arr = (await redis('HGETALL', k(h))) || [];
  const out = [];
  for (let i = 0; i < arr.length; i += 2) { try { out.push(JSON.parse(arr[i + 1])); } catch {} }
  return out;
}

export const rid = (n = 10) => crypto.randomBytes(n).toString('base64url');
export const now = () => Date.now();
// Vietnam calendar day, e.g. 2026-12-07
export const vnDay = (t = Date.now()) => new Date(t + 7 * 3600e3).toISOString().slice(0, 10);

export function hashPw(pw, salt = crypto.randomBytes(16).toString('hex')) {
  return { salt, hash: crypto.scryptSync(pw, salt, 32).toString('hex') };
}
export function checkPw(pw, rec) {
  if (!rec) return false;
  const h = crypto.scryptSync(pw, rec.salt, 32);
  const want = Buffer.from(rec.hash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}

export function cookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
export function setCookie(res, name, val, maxAgeSec) {
  const c = `${name}=${encodeURIComponent(val)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAgeSec}`;
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', prev ? [].concat(prev, c) : c);
}

export async function teacher(req) {
  const t = cookies(req).nt;
  if (!t) return false;
  return (await redis('GET', k('tsess:' + t))) === '1';
}
export async function student(req) {
  const t = cookies(req).ns;
  if (!t) return null;
  const sid = await redis('GET', k('ssess:' + t));
  if (!sid) return null;
  return hgetJ('students', sid);
}

export const clean = (s, max = 200) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
export const nameKey = (s) =>
  clean(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();

export function send(res, code, obj) {
  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(obj));
}

export async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw Object.assign(new Error('File quá lớn'), { code: 413 });
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}

// ---- Streak ----
export function streakOf(days) {
  // days: array of 'YYYY-MM-DD'
  const set = new Set(days);
  const today = vnDay();
  const yest = vnDay(Date.now() - 86400e3);
  let start = set.has(today) ? today : set.has(yest) ? yest : null;
  let cur = 0;
  if (start) {
    let d = new Date(start + 'T00:00:00Z');
    while (set.has(d.toISOString().slice(0, 10))) { cur++; d = new Date(d.getTime() - 86400e3); }
  }
  // best streak
  const sorted = [...set].sort();
  let best = 0, run = 0, prev = null;
  for (const s of sorted) {
    const t = new Date(s + 'T00:00:00Z').getTime();
    run = prev !== null && t - prev === 86400e3 ? run + 1 : 1;
    best = Math.max(best, run);
    prev = t;
  }
  return { cur, best, total: set.size, today: set.has(today) };
}

export const DEFAULT_SETTINGS = {
  nameHint: 'Tên của bạn + ngày sinh, ví dụ: Quốc 12 tháng 11',
  milestones: [
    { days: 3, badge: '🌱', title: 'Khởi động', prize: '' },
    { days: 7, badge: '🔥', title: 'Một tuần chăm chỉ', prize: '' },
    { days: 14, badge: '⭐', title: 'Hai tuần không nghỉ', prize: '' },
    { days: 30, badge: '🏆', title: 'Nhà vô địch 30 ngày', prize: '' },
  ],
};
export async function settings() {
  const s = await redis('GET', k('settings'));
  return s ? { ...DEFAULT_SETTINGS, ...JSON.parse(s) } : DEFAULT_SETTINGS;
}

export const MAX_FILE = 4 * 1024 * 1024; // 4MB raw (Vercel body limit ~4.5MB)
export const STORE_CAP = 200 * 1024 * 1024; // keep well under Upstash free 256MB
