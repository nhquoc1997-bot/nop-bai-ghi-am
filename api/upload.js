// Raw audio upload. Student: ?kind=sub&tid=..&part=..&dur=..  Teacher voice feedback: ?kind=fb&id=<subId>
import { redis, k, hgetJ, hsetJ, rid, now, vnDay, teacher, student, send, readBody, MAX_FILE, STORE_CAP } from './_lib.js';

const OK_TYPES = /^(audio|video)\//;

export default async function handler(req, res) {
  try {
    if (req.method !== 'POST') return send(res, 405, { error: 'POST only' });
    const q = Object.fromEntries(new URL(req.url, 'http://x').searchParams);
    const mime = String(req.headers['content-type'] || '').split(';')[0].trim() || 'audio/webm';
    if (!OK_TYPES.test(mime)) return send(res, 400, { error: 'Chỉ nhận file ghi âm (âm thanh)' });

    const used = Number(await redis('GET', k('bytes'))) || 0;
    if (used > STORE_CAP) return send(res, 507, { error: 'Kho lưu trữ đã đầy. Nhờ thầy xoá bớt file cũ.' });

    let sub, owner;
    if (q.kind === 'fb') {
      if (!(await teacher(req))) return send(res, 401, { error: 'Thầy cần đăng nhập lại' });
      sub = await hgetJ('subs', String(q.id));
      if (!sub) return send(res, 404, { error: 'Không thấy bài nộp' });
    } else {
      owner = await student(req);
      if (!owner) return send(res, 401, { error: 'Bạn cần vào lớp lại' });
      const task = await hgetJ('tasks', String(q.tid));
      if (!task || !(task.cids || []).includes(owner.cid)) return send(res, 404, { error: 'Không thấy bài này' });
    }

    const buf = await readBody(req, MAX_FILE);
    if (buf.length < 200) return send(res, 400, { error: 'File ghi âm trống, bạn thử ghi lại nhé' });
    const aid = rid(16);
    const val = mime + '|' + buf.toString('base64');
    await redis('SET', k('audio:' + aid), val);
    await redis('INCRBY', k('bytes'), val.length);

    const drop = async (old) => {
      if (!old) return;
      const n = Number(await redis('STRLEN', k('audio:' + old))) || 0;
      await redis('DEL', k('audio:' + old));
      await redis('DECRBY', k('bytes'), n);
    };

    if (q.kind === 'fb') {
      await drop(sub.fbAid);
      Object.assign(sub, { fbAid: aid, fbMime: mime, reviewed: true, reviewedAt: now(), fbSeen: false, opened: true });
    } else {
      const part = Number(q.part) || 0;
      const id = `${q.tid}.${owner.sid}.${part}`;
      const old = await hgetJ('subs', id);
      if (old) { await drop(old.aid); await drop(old.fbAid); }
      sub = {
        id, tid: String(q.tid), sid: owner.sid, cid: owner.cid, part, kind: 'audio', aid, mime,
        size: buf.length, dur: Math.round(Number(q.dur) || 0), upload: q.up === '1',
        text: '', at: now(), reviewed: false, done: false,
      };
      await redis('SADD', k('days:' + owner.sid), vnDay());
    }
    await hsetJ('subs', sub.id, sub);
    send(res, 200, { sub });
  } catch (e) {
    if (!e.code) console.error(e);
    send(res, e.code || 500, { error: e.code ? e.message : 'Lỗi máy chủ: ' + e.message });
  }
}
