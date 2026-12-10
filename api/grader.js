// Lối chấm bài riêng cho Claude (đọc bài chưa chấm, lấy file ghi âm, dán link bài sửa).
// Chỉ bật khi biến môi trường GRADER_TOKEN có giá trị (từ 24 ký tự). Mọi yêu cầu phải kèm ?t=<GRADER_TOKEN>.
//   ?a=list                     -> danh sách bài chưa chấm
//   ?a=audio&id=<aid>           -> { mime, b64 } của file ghi âm
//   ?a=save&id=<subId>&link=..&note=..  -> lưu link bài sửa + ghi chú, chuyển "Đã chấm"
import crypto from 'node:crypto';
import { redis, k, hgetJ, hsetJ, hallJ, now, clean, send } from './_lib.js';

function okToken(t) {
  const want = process.env.GRADER_TOKEN || '';
  if (want.length < 24 || !t) return false;
  const a = crypto.createHash('sha256').update(String(t)).digest();
  const b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

function partText(t, p) {
  if (!t) return '';
  if (t.type === 'qa') return t.questions[p] || '';
  if (t.type === 'taboo') return (t.words[p] || {}).word || '';
  return t.text || '';
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  try {
    const q = new URL(req.url, 'http://x').searchParams;
    if (!okToken(q.get('t'))) return send(res, 404, { error: 'Not found' });
    const a = q.get('a');

    if (a === 'list') {
      const [subs, tasks, students, classes] = await Promise.all([hallJ('subs'), hallJ('tasks'), hallJ('students'), hallJ('classes')]);
      const T = Object.fromEntries(tasks.map((t) => [t.id, t]));
      const S = Object.fromEntries(students.map((s) => [s.sid, s]));
      const C = Object.fromEntries(classes.map((c) => [c.id, c.name]));
      const items = subs.filter((s) => !s.done).sort((x, y) => x.at - y.at).map((s) => {
        const t = T[s.tid];
        return {
          id: s.id, student: (S[s.sid] || {}).name || '(đã xoá)', class: C[s.cid] || '', task: t ? t.title : '(đã xoá)',
          type: t ? t.type : '', part: s.part, prompt: partText(t, s.part), kind: s.kind, text: s.text || '',
          aid: s.aid || null, dur: s.dur || 0, upload: !!s.upload, at: new Date(s.at).toISOString(),
        };
      });
      return send(res, 200, { count: items.length, items });
    }

    if (a === 'audio') {
      const id = q.get('id') || '';
      if (!/^[A-Za-z0-9_-]{10,40}$/.test(id)) return send(res, 400, { error: 'bad id' });
      const val = await redis('GET', k('audio:' + id));
      if (!val) return send(res, 404, { error: 'File đã bị xoá' });
      const i = val.indexOf('|');
      return send(res, 200, { id, mime: val.slice(0, i), b64: val.slice(i + 1) });
    }

    if (a === 'save') {
      const s = await hgetJ('subs', String(q.get('id') || ''));
      if (!s) return send(res, 404, { error: 'Không thấy bài nộp' });
      const link = String(q.get('link') || '').trim().slice(0, 1000);
      if (!/^https:\/\/[^\s<>"']+$/i.test(link)) return send(res, 400, { error: 'Link bài sửa phải bắt đầu bằng https://' });
      s.docLink = link;
      if (q.has('note')) s.note = clean(q.get('note'), 300);
      s.done = true; if (!s.gradedAt) s.gradedAt = now();
      s.reviewed = true; s.reviewedAt = now(); s.fbSeen = false; s.opened = true;
      await hsetJ('subs', s.id, s);
      return send(res, 200, { ok: true, id: s.id, done: s.done, docLink: s.docLink, note: s.note || '' });
    }

    return send(res, 400, { error: 'Thiếu a=list|audio|save' });
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: 'Lỗi máy chủ: ' + e.message });
  }
}
