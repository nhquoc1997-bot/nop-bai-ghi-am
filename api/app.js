import {
  redis, pipe, k, hgetJ, hsetJ, hallJ, rid, now, vnDay, hashPw, checkPw, cookies, setCookie,
  teacher, student, clean, nameKey, send, streakOf, settings, DEFAULT_SETTINGS, STORE_CAP,
} from './_lib.js';

const TYPES = ['pron', 'qa', 'taboo'];

async function body(req) {
  if (req.method !== 'POST') return Object.fromEntries(new URL(req.url, 'http://x').searchParams);
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  const chunks = [];
  for await (const c of req) chunks.push(c);
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return {}; }
}

async function publicClasses() {
  return (await hallJ('classes')).filter((c) => !c.hidden).sort((a, b) => a.created - b.created)
    .map((c) => ({ id: c.id, name: c.name, level: c.level || '' }));
}

async function allDays(sids) {
  if (!sids.length) return {};
  const res = await pipe(sids.map((s) => ['SMEMBERS', k('days:' + s)]));
  const out = {};
  sids.forEach((s, i) => (out[s] = res[i] || []));
  return out;
}

async function delAudio(aids) {
  aids = aids.filter(Boolean);
  if (!aids.length) return;
  const lens = await pipe(aids.map((a) => ['STRLEN', k('audio:' + a)]));
  const freed = lens.reduce((s, n) => s + (n || 0), 0);
  await pipe([...aids.map((a) => ['DEL', k('audio:' + a)]), ['DECRBY', k('bytes'), freed]]);
}

function subFiles(s) { return [s.aid, s.fbAid].filter(Boolean); }

async function deleteSubs(subs) {
  if (!subs.length) return;
  await delAudio(subs.flatMap(subFiles));
  await redis('HDEL', k('subs'), ...subs.map((s) => s.id));
}

const actions = {
  // ---------- public ----------
  async boot(req) {
    const [auth, st, isT, classes, set] = await Promise.all([
      redis('EXISTS', k('auth')), student(req), teacher(req), publicClasses(), settings(),
    ]);
    return { setup: !!auth, teacher: isT, student: st, classes, nameHint: set.nameHint };
  },
  async setup(req, res, b) {
    if (await redis('EXISTS', k('auth'))) throw err(400, 'Đã có mật khẩu rồi');
    if (!b.pw || String(b.pw).length < 6) throw err(400, 'Mật khẩu cần ít nhất 6 ký tự');
    await redis('SET', k('auth'), JSON.stringify(hashPw(String(b.pw))));
    return newTeacherSession(res);
  },
  async login(req, res, b) {
    const rec = JSON.parse((await redis('GET', k('auth'))) || 'null');
    if (!checkPw(String(b.pw || ''), rec)) throw err(401, 'Sai mật khẩu');
    return newTeacherSession(res);
  },
  async logout(req, res) {
    const t = cookies(req).nt;
    if (t) await redis('DEL', k('tsess:' + t));
    setCookie(res, 'nt', '', 0);
    return { ok: true };
  },
  async slogin(req, res, b) {
    const cls = await hgetJ('classes', String(b.cid || ''));
    if (!cls) throw err(400, 'Chọn lớp của bạn');
    const name = clean(b.name, 60);
    if (nameKey(name).length < 2) throw err(400, 'Nhập tên của bạn');
    const key = cls.id + ':' + nameKey(name);
    let sid = await redis('HGET', k('sname'), key);
    let st = sid && (await hgetJ('students', sid));
    if (!st) {
      st = { sid: rid(8), cid: cls.id, name, key, created: now(), seenAt: 0 };
      await hsetJ('students', st.sid, st);
      await redis('HSET', k('sname'), key, st.sid);
    }
    const t = rid(24);
    await redis('SET', k('ssess:' + t), st.sid, 'EX', 180 * 86400);
    setCookie(res, 'ns', t, 180 * 86400);
    return { student: st };
  },
  async slogout(req, res) {
    const t = cookies(req).ns;
    if (t) await redis('DEL', k('ssess:' + t));
    setCookie(res, 'ns', '', 0);
    return { ok: true };
  },

  // ---------- student ----------
  async sdata(req) {
    const me = await needStudent(req);
    const [tasks, subs, set, students, cls] = await Promise.all([
      hallJ('tasks'), hallJ('subs'), settings(), hallJ('students'), hgetJ('classes', me.cid),
    ]);
    const mates = students.filter((s) => s.cid === me.cid);
    const days = await allDays(mates.map((s) => s.sid));
    const board = mates.map((s) => ({ sid: s.sid, name: s.name, ...streakOf(days[s.sid]) }))
      .sort((a, b) => b.cur - a.cur || b.best - a.best || b.total - a.total);
    const awards = (await redis('HGETALL', k('awards'))) || [];
    const myAwards = {};
    for (let i = 0; i < awards.length; i += 2) {
      const [sid, d] = awards[i].split(':');
      if (sid === me.sid) myAwards[d] = Number(awards[i + 1]);
    }
    return {
      me, className: cls ? cls.name : '',
      tasks: tasks.filter((t) => (t.cids || []).includes(me.cid) && !t.hidden).sort((a, b) => b.created - a.created),
      subs: subs.filter((s) => s.sid === me.sid),
      streak: streakOf(days[me.sid]),
      milestones: set.milestones, awards: myAwards,
      board: board.map(({ sid, name, cur, best }) => ({ me: sid === me.sid, name, cur, best })),
    };
  },
  async sanswer(req, res, b) {
    const me = await needStudent(req);
    const task = await hgetJ('tasks', String(b.tid));
    if (!task || !(task.cids || []).includes(me.cid)) throw err(404, 'Không thấy bài này');
    const part = Number(b.part) || 0;
    const text = clean(b.text, 3000);
    if (!text) throw err(400, 'Bạn chưa viết gì');
    const id = `${task.id}.${me.sid}.${part}`;
    const old = await hgetJ('subs', id);
    if (old) await delAudio(subFiles(old));
    const sub = { id, tid: task.id, sid: me.sid, cid: me.cid, part, kind: 'text', text, at: now(), reviewed: false, done: false };
    await hsetJ('subs', id, sub);
    await redis('SADD', k('days:' + me.sid), vnDay());
    return { sub };
  },
  async sseen(req) {
    const me = await needStudent(req);
    me.seenAt = now();
    await hsetJ('students', me.sid, me);
    const subs = (await hallJ('subs')).filter((s) => s.sid === me.sid && s.reviewed && !s.fbSeen);
    if (subs.length) await pipe(subs.map((s) => ['HSET', k('subs'), s.id, JSON.stringify({ ...s, fbSeen: true })]));
    return { ok: true };
  },

  // ---------- teacher ----------
  async tdata(req) {
    await needTeacher(req);
    const [classes, students, tasks, subs, set, bytes, awardsRaw] = await Promise.all([
      hallJ('classes'), hallJ('students'), hallJ('tasks'), hallJ('subs'), settings(),
      redis('GET', k('bytes')), redis('HGETALL', k('awards')),
    ]);
    const days = await allDays(students.map((s) => s.sid));
    students.forEach((s) => Object.assign(s, { streak: streakOf(days[s.sid]) }));
    const awards = {};
    for (let i = 0; i < (awardsRaw || []).length; i += 2) awards[awardsRaw[i]] = Number(awardsRaw[i + 1]);
    return {
      classes: classes.sort((a, b) => a.created - b.created), students, tasks: tasks.sort((a, b) => b.created - a.created),
      subs: subs.sort((a, b) => b.at - a.at), settings: set, awards,
      bytes: Math.max(0, Number(bytes) || 0), cap: STORE_CAP, today: vnDay(),
    };
  },
  async 'class.save'(req, res, b) {
    await needTeacher(req);
    const name = clean(b.name, 80);
    if (!name) throw err(400, 'Nhập tên lớp');
    const c = (b.id && (await hgetJ('classes', String(b.id)))) || { id: rid(6), created: now() };
    Object.assign(c, { name, level: clean(b.level, 30) });
    await hsetJ('classes', c.id, c);
    return { cls: c };
  },
  async 'class.del'(req, res, b) {
    await needTeacher(req);
    const id = String(b.id);
    const sts = (await hallJ('students')).filter((s) => s.cid === id);
    const subs = (await hallJ('subs')).filter((s) => s.cid === id);
    await deleteSubs(subs);
    if (sts.length) {
      await redis('HDEL', k('students'), ...sts.map((s) => s.sid));
      await redis('HDEL', k('sname'), ...sts.map((s) => s.key));
      await pipe(sts.map((s) => ['DEL', k('days:' + s.sid)]));
    }
    await redis('HDEL', k('classes'), id);
    const tasks = await hallJ('tasks');
    for (const t of tasks) if ((t.cids || []).includes(id)) { t.cids = t.cids.filter((x) => x !== id); await hsetJ('tasks', t.id, t); }
    return { ok: true };
  },
  async 'student.rename'(req, res, b) {
    await needTeacher(req);
    const st = await hgetJ('students', String(b.sid));
    if (!st) throw err(404, 'Không thấy học viên');
    const name = clean(b.name, 60);
    const key = st.cid + ':' + nameKey(name);
    const taken = await redis('HGET', k('sname'), key);
    if (taken && taken !== st.sid) throw err(400, 'Trong lớp đã có người tên này');
    await redis('HDEL', k('sname'), st.key);
    Object.assign(st, { name, key });
    await hsetJ('students', st.sid, st);
    await redis('HSET', k('sname'), key, st.sid);
    return { ok: true };
  },
  async 'student.del'(req, res, b) {
    await needTeacher(req);
    const st = await hgetJ('students', String(b.sid));
    if (!st) return { ok: true };
    await deleteSubs((await hallJ('subs')).filter((s) => s.sid === st.sid));
    await pipe([['HDEL', k('students'), st.sid], ['HDEL', k('sname'), st.key], ['DEL', k('days:' + st.sid)]]);
    return { ok: true };
  },
  async 'task.save'(req, res, b) {
    await needTeacher(req);
    const t = b.task || {};
    if (!TYPES.includes(t.type)) throw err(400, 'Loại bài không hợp lệ');
    const old = t.id ? await hgetJ('tasks', String(t.id)) : null;
    const task = {
      id: old ? old.id : rid(6), created: old ? old.created : now(), updated: now(),
      type: t.type, title: clean(t.title, 120), note: clean(t.note, 1000),
      cids: (t.cids || []).map(String).slice(0, 50),
      text: t.type === 'pron' ? String(t.text || '').trim().slice(0, 5000) : '',
      questions: t.type === 'qa' ? (t.questions || []).map((q) => clean(q, 500)).filter(Boolean).slice(0, 30) : [],
      words: t.type === 'taboo'
        ? (t.words || []).map((w) => ({ word: clean(w.word, 60), banned: (w.banned || []).map((x) => clean(x, 40)).filter(Boolean).slice(0, 8) }))
          .filter((w) => w.word).slice(0, 30)
        : [],
      due: clean(t.due, 10),
    };
    if (!task.title) throw err(400, 'Nhập tên bài');
    if (!task.cids.length) throw err(400, 'Chọn ít nhất một lớp');
    if (task.type === 'pron' && !task.text) throw err(400, 'Nhập đoạn văn cho học viên đọc');
    if (task.type === 'qa' && !task.questions.length) throw err(400, 'Nhập ít nhất một câu hỏi');
    if (task.type === 'taboo' && !task.words.length) throw err(400, 'Nhập ít nhất một từ');
    await hsetJ('tasks', task.id, task);
    return { task };
  },
  async 'task.del'(req, res, b) {
    await needTeacher(req);
    const id = String(b.id);
    await deleteSubs((await hallJ('subs')).filter((s) => s.tid === id));
    await redis('HDEL', k('tasks'), id);
    return { ok: true };
  },
  async 'sub.review'(req, res, b) {
    await needTeacher(req);
    const s = await hgetJ('subs', String(b.id));
    if (!s) throw err(404, 'Không thấy bài nộp');
    if ('comment' in b) s.comment = String(b.comment || '').slice(0, 3000);
    if ('marks' in b) s.marks = (b.marks || []).map(Number).filter((n) => Number.isInteger(n) && n >= 0).slice(0, 500);
    if ('score' in b) s.score = clean(b.score, 20);
    if ('docLink' in b) {
      const link = String(b.docLink || '').trim().slice(0, 1000);
      if (link && !/^https:\/\/[^\s<>"']+$/i.test(link)) throw err(400, 'Link bài sửa phải bắt đầu bằng https://');
      s.docLink = link;
    }
    if ('note' in b) s.note = clean(b.note, 300);
    if ('done' in b) { s.done = !!b.done; if (s.done && !s.gradedAt) s.gradedAt = now(); if (!s.done) delete s.gradedAt; }
    s.reviewed = !!(s.comment || (s.marks && s.marks.length) || s.fbAid || s.score || s.docLink || s.note);
    if (s.reviewed) { s.reviewedAt = now(); s.fbSeen = false; }
    s.opened = true;
    await hsetJ('subs', s.id, s);
    return { sub: s };
  },
  async 'sub.open'(req, res, b) {
    await needTeacher(req);
    const s = await hgetJ('subs', String(b.id));
    if (s && !s.opened) { s.opened = true; await hsetJ('subs', s.id, s); }
    return { ok: true };
  },
  async 'sub.delfile'(req, res, b) {
    await needTeacher(req);
    const ids = (b.ids || []).map(String);
    const subs = (await pipe(ids.map((id) => ['HGET', k('subs'), id]))).filter(Boolean).map((x) => JSON.parse(x));
    await delAudio(subs.flatMap(subFiles));
    await pipe(subs.map((s) => {
      const n = { ...s, fileDeleted: !!s.aid || s.fileDeleted, aid: null, fbAid: null };
      return ['HSET', k('subs'), s.id, JSON.stringify(n)];
    }));
    return { ok: true, n: subs.length };
  },
  async 'sub.del'(req, res, b) {
    await needTeacher(req);
    const ids = (b.ids || []).map(String);
    const subs = (await pipe(ids.map((id) => ['HGET', k('subs'), id]))).filter(Boolean).map((x) => JSON.parse(x));
    await deleteSubs(subs);
    return { ok: true };
  },
  async 'settings.save'(req, res, b) {
    await needTeacher(req);
    const cur = await settings();
    const n = {
      nameHint: 'nameHint' in b ? clean(b.nameHint, 200) : cur.nameHint,
      milestones: 'milestones' in b
        ? (b.milestones || []).map((m) => ({ days: Math.max(1, Math.min(365, parseInt(m.days) || 1)), badge: clean(m.badge, 8) || '⭐', title: clean(m.title, 60), prize: clean(m.prize, 200) }))
          .sort((a, b) => a.days - b.days).slice(0, 12)
        : cur.milestones,
    };
    await redis('SET', k('settings'), JSON.stringify(n));
    return { settings: n };
  },
  async 'award.toggle'(req, res, b) {
    await needTeacher(req);
    const key = `${b.sid}:${parseInt(b.days)}`;
    const has = await redis('HEXISTS', k('awards'), key);
    if (has) await redis('HDEL', k('awards'), key); else await redis('HSET', k('awards'), key, now());
    return { given: !has };
  },
  async 'pw.change'(req, res, b) {
    await needTeacher(req);
    const rec = JSON.parse((await redis('GET', k('auth'))) || 'null');
    if (!checkPw(String(b.old || ''), rec)) throw err(400, 'Mật khẩu cũ không đúng');
    if (!b.pw || String(b.pw).length < 6) throw err(400, 'Mật khẩu mới cần ít nhất 6 ký tự');
    await redis('SET', k('auth'), JSON.stringify(hashPw(String(b.pw))));
    return { ok: true };
  },
};

function err(code, msg) { return Object.assign(new Error(msg), { code }); }
async function needTeacher(req) { if (!(await teacher(req))) throw err(401, 'Thầy cần đăng nhập lại'); }
async function needStudent(req) { const s = await student(req); if (!s) throw err(401, 'Bạn cần vào lớp lại'); return s; }
async function newTeacherSession(res) {
  const t = rid(24);
  await redis('SET', k('tsess:' + t), '1', 'EX', 90 * 86400);
  setCookie(res, 'nt', t, 90 * 86400);
  return { teacher: true };
}

export default async function handler(req, res) {
  try {
    const b = await body(req);
    const fn = actions[b.a];
    if (!fn) return send(res, 404, { error: 'Không có thao tác này' });
    if (req.method !== 'POST' && !['boot', 'sdata', 'tdata'].includes(b.a)) return send(res, 405, { error: 'POST only' });
    send(res, 200, await fn(req, res, b));
  } catch (e) {
    if (!e.code) console.error(e);
    send(res, e.code || 500, { error: e.code ? e.message : 'Lỗi máy chủ: ' + e.message });
  }
}
