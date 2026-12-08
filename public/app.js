/* Nộp bài ghi âm – Thầy Bob. Student + teacher in one page. Teacher at #thay */
'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const APP = $('#app');
const SITE = location.origin + '/';
const TYPE = {
  pron: { ico: '🗣️', label: 'Phát âm', desc: 'Thầy nhập đoạn văn, học viên đọc và ghi âm' },
  qa: { ico: '💬', label: 'Trả lời câu hỏi', desc: 'Trả lời bằng ghi âm, viết, hoặc gửi file' },
  taboo: { ico: '🚫', label: 'Mô tả từ Taboo', desc: 'Mô tả từ mà không dùng các từ cấm' },
};
const S = { boot: null, d: null, view: 'list', tid: null, tab: 'subs', f: { cls: '', task: '', st: 'todo' }, marks: {}, sel: new Set(), edit: null, openCls: '', pending: {}, bulk: null };

function toast(msg, ms = 2600) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), ms); }
async function api(a, data = {}) {
  const r = await fetch('/api/app', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ a, ...data }), credentials: 'same-origin' });
  const j = await r.json().catch(() => ({ error: 'Mạng có vấn đề, thử lại nhé' }));
  if (!r.ok || j.error) throw new Error(j.error || 'Lỗi ' + r.status);
  return j;
}
const run = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { toast('⚠️ ' + e.message, 4000); } };
const ago = (t) => {
  const s = (Date.now() - t) / 1000;
  if (s < 60) return 'vừa xong'; if (s < 3600) return Math.floor(s / 60) + ' phút trước';
  if (s < 86400) return Math.floor(s / 3600) + ' giờ trước';
  const d = new Date(t); return d.getDate() + '/' + (d.getMonth() + 1) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
};
const mmss = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
const kb = (n) => (n > 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.round(n / 1024) + ' KB');
const partsOf = (t) => (t.type === 'pron' ? [0] : t.type === 'qa' ? t.questions.map((_, i) => i) : t.words.map((_, i) => i));
const partName = (t, p) => (t.type === 'pron' ? 'Bài đọc' : t.type === 'qa' ? 'Câu ' + (p + 1) : 'Từ ' + (p + 1) + (t.words[p] ? ': ' + t.words[p].word : ''));
const audioUrl = (aid) => '/api/audio?id=' + encodeURIComponent(aid);
const isTeacherRoute = () => location.hash.startsWith('#thay');

// Split reading text into words, keeping spaces/newlines. Word index counts only non-space tokens.
function readingHTML(text, marks = [], markable = false) {
  const set = new Set(marks); let i = 0;
  const html = String(text).split(/(\s+)/).map((tok) => {
    if (!tok) return ''; if (/^\s+$/.test(tok)) return esc(tok);
    const n = i++; return `<span class="w${set.has(n) ? ' bad' : ''}" data-w="${n}">${esc(tok)}</span>`;
  }).join('');
  return `<div class="reading${markable ? ' mark' : ''}">${html}</div>`;
}

/* ================= Recorder ================= */
const REC = { mr: null, chunks: [], el: null, t0: 0, timer: null, blob: null, stream: null };
const MAX_SEC = 180;
function pickMime() {
  if (!window.MediaRecorder) return null;
  for (const m of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']) if (MediaRecorder.isTypeSupported(m)) return m;
  return '';
}
function recHTML(attrs, label = '🎙 Ghi âm', allowFile = true) {
  const a = Object.entries(attrs).map(([k, v]) => `data-${k}="${esc(v)}"`).join(' ');
  return `<div class="rec" ${a}>
    <div class="r-idle row"><button class="btn pri recbtn" data-act="rec-start">${label}</button>
      ${allowFile ? `<label class="btn sm">📎 Gửi file<input type="file" accept="audio/*,.m4a,.mp3,.aac,.wav,.ogg,.opus,.amr" data-act="rec-file" hidden></label>` : ''}</div>
    <div class="r-live" hidden><div class="live"><span class="dot"></span><span class="t">0:00</span><span class="muted small grow">tối đa ${MAX_SEC / 60} phút</span><button class="btn sm" data-act="rec-stop">⏹ Dừng</button></div></div>
    <div class="r-done" hidden><audio controls preload="metadata"></audio><div class="row"><button class="btn ok" data-act="rec-send">📤 Gửi</button><button class="btn" data-act="rec-redo">↺ Ghi lại</button></div></div>
  </div>`;
}
function recShow(el, which) { ['idle', 'live', 'done'].forEach((w) => ($('.r-' + w, el).hidden = w !== which)); }
// Recordings not yet sent survive page re-renders (e.g. after sending another question).
const recKey = (el) => (el.dataset.kind === 'fb' ? 'fb.' + el.dataset.id : el.dataset.tid + '.' + el.dataset.part);
function recKeep(el) { S.pending[recKey(el)] = { blob: el._blob, dur: el._dur, up: el._up, url: $('audio', el).src }; }
function recRestoreAll() {
  $$('.rec').forEach((el) => {
    const p = S.pending[recKey(el)]; if (!p || REC.mr) return;
    Object.assign(el, { _blob: p.blob, _dur: p.dur, _up: p.up }); $('audio', el).src = p.url; recShow(el, 'done');
  });
}
async function recStart(el) {
  if (REC.mr) return toast('Đang ghi một chỗ khác, dừng trước đã nhé');
  const mime = pickMime();
  if (mime === null) return toast('Trình duyệt này không ghi âm được. Hãy dùng nút "Gửi file" hoặc mở bằng Chrome/Safari.', 5000);
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }); }
  catch { return toast('Bạn cần cho phép dùng micro để ghi âm', 5000); }
  const mr = new MediaRecorder(stream, mime ? { mimeType: mime, audioBitsPerSecond: 32000 } : { audioBitsPerSecond: 32000 });
  Object.assign(REC, { mr, chunks: [], el, stream, t0: Date.now(), blob: null });
  mr.ondataavailable = (e) => e.data.size && REC.chunks.push(e.data);
  mr.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    REC.blob = new Blob(REC.chunks, { type: (mr.mimeType || mime || 'audio/webm').split(';')[0] });
    REC.dur = (Date.now() - REC.t0) / 1000;
    el._blob = REC.blob; el._dur = REC.dur; el._up = false;
    const au = $('audio', el); au.src = URL.createObjectURL(REC.blob);
    recShow(el, 'done'); REC.mr = null; clearInterval(REC.timer); recKeep(el);
    if (!el.isConnected) recRestoreAll();
  };
  mr.start(1000);
  recShow(el, 'live');
  REC.timer = setInterval(() => {
    const s = (Date.now() - REC.t0) / 1000; $('.t', el).textContent = mmss(s);
    if (s >= MAX_SEC) recStop();
  }, 250);
}
function recStop() { if (REC.mr && REC.mr.state !== 'inactive') REC.mr.stop(); }
function fileMime(f) {
  if (f.type && /^(audio|video)\//.test(f.type)) return f.type;
  const ext = (f.name.split('.').pop() || '').toLowerCase();
  return { m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', webm: 'audio/webm', amr: 'audio/amr' }[ext] || 'audio/mpeg';
}
function recFile(el, f) {
  if (!f) return;
  if (f.size > 4 * 1024 * 1024) return toast('File lớn hơn 4MB. Bạn ghi âm trực tiếp trên trang này sẽ nhẹ hơn nhé.', 5000);
  el._blob = new Blob([f], { type: fileMime(f) }); el._dur = 0; el._up = true;
  $('audio', el).src = URL.createObjectURL(el._blob);
  recShow(el, 'done'); recKeep(el);
}
async function recSend(el) {
  const blob = el._blob; if (!blob) return;
  const btn = $('[data-act=rec-send]', el); btn.disabled = true; btn.textContent = 'Đang gửi…';
  const d = el.dataset;
  const qs = d.kind === 'fb' ? { kind: 'fb', id: d.id } : { kind: 'sub', tid: d.tid, part: d.part, dur: Math.round(el._dur || 0), up: el._up ? '1' : '0' };
  try {
    const r = await fetch('/api/upload?' + new URLSearchParams(qs), { method: 'POST', headers: { 'Content-Type': blob.type || 'audio/webm' }, body: blob, credentials: 'same-origin' });
    const j = await r.json().catch(() => ({ error: r.status === 413 ? 'File quá lớn' : 'Mạng có vấn đề' }));
    if (!r.ok || j.error) throw new Error(j.error || 'Lỗi ' + r.status);
    delete S.pending[recKey(el)];
    toast(d.kind === 'fb' ? '✅ Đã gửi nhận xét bằng giọng nói' : '✅ Đã nộp bài! Giỏi lắm 🎉');
    await reload();
  } catch (e) { toast('⚠️ ' + e.message, 5000); btn.disabled = false; btn.textContent = '📤 Gửi lại'; }
}

/* ================= Student ================= */
function studentLogin() {
  const b = S.boot; const pre = (location.hash.match(/lop=([\w-]+)/) || [])[1] || '';
  APP.innerHTML = `<div class="wrap narrow"><div class="center" style="padding:30px 0 10px"><div style="font-size:52px">🎙</div>
    <h1>Nộp bài ghi âm</h1><div class="muted">Lớp tiếng Anh giao tiếp – Thầy Bob</div></div>
    <div class="card">${b.classes.length ? `
      <label class="f">Lớp của bạn</label>
      <select id="lcls"><option value="">— Chọn lớp —</option>${b.classes.map((c) => `<option value="${c.id}" ${c.id === pre ? 'selected' : ''}>${esc(c.name)}${c.level ? ' · ' + esc(c.level) : ''}</option>`).join('')}</select>
      <label class="f">Tên của bạn</label><input id="lname" type="text" autocomplete="name" placeholder="${esc(b.nameHint)}">
      <div class="muted small" style="margin-top:6px">Nhập đúng như mẫu: <b>${esc(b.nameHint)}</b>. Lần sau nhập lại y như vậy để vào đúng tài khoản (có dấu hay không dấu đều được).</div>
      <button class="btn pri block" style="margin-top:16px" data-act="slogin">Vào lớp</button>`
      : `<div class="center muted" style="padding:20px">Thầy chưa mở lớp nào. Bạn quay lại sau nhé!</div>`}</div>
    <div class="center small" style="padding:10px"><a href="#thay" class="muted">Thầy đăng nhập</a></div></div>`;
}
const newOf = (d) => {
  const newTasks = d.tasks.filter((t) => t.created > (d.me.seenAt || 0));
  const fb = d.subs.filter((s) => s.reviewed && !s.fbSeen);
  return { newTasks, fb };
};
function sHeader(d) {
  const st = d.streak;
  return `<div class="top"><div class="in"><div class="grow"><b>${esc(d.me.name)}</b><div class="muted small">${esc(d.className)}</div></div>
    <button class="btn sm" data-act="s-tab" data-v="streak" title="Chuỗi ngày">${st.today ? '🔥' : '🕯️'} ${st.cur} ngày</button>
    <button class="btn sm" data-act="slogout">Thoát</button></div></div>`;
}
function studentHome() {
  const d = S.d; if (!d) return;
  if (S.view === 'task') return studentTask();
  if (S.view === 'streak') return studentStreak();
  const { newTasks, fb } = newOf(d);
  const notes = [...newTasks.map((t) => ({ t, msg: `📢 Bài mới: <b>${esc(t.title)}</b>` })),
    ...fb.map((s) => { const t = d.tasks.find((x) => x.id === s.tid); return t && { t, msg: `✅ Thầy đã nhận xét <b>${esc(t.title)}</b> – ${esc(partName(t, s.part))}` }; }).filter(Boolean)];
  const st = d.streak;
  APP.innerHTML = sHeader(d) + `<div class="wrap narrow">
    ${notes.length ? `<div class="notice"><div class="row sp"><b>🔔 Thông báo (${notes.length})</b><button class="link small" data-act="sseen">Đã xem hết</button></div>
      ${notes.slice(0, 8).map((n) => `<div style="margin-top:6px;cursor:pointer" data-act="open-task" data-id="${n.t.id}">${n.msg} →</div>`).join('')}</div>` : ''}
    <div class="card" data-act="s-tab" data-v="streak" style="cursor:pointer"><div class="streak"><div class="flame">${st.today ? '🔥' : '🕯️'}</div>
      <div class="grow"><div class="n">${st.cur} ngày</div><div class="muted small">${st.today ? 'Hôm nay bạn đã nộp bài. Tuyệt vời!' : st.cur ? 'Nộp 1 bài hôm nay để giữ chuỗi nhé!' : 'Nộp 1 bài mỗi ngày để bắt đầu chuỗi!'}</div></div>
      <span class="muted">›</span></div></div>
    ${gradedHTML(d)}
    <h2>Bài tập</h2>
    <div class="card list">${d.tasks.length ? d.tasks.map((t) => {
      const ps = partsOf(t); const mine = d.subs.filter((s) => s.tid === t.id);
      const done = ps.filter((p) => mine.some((s) => s.part === p)).length;
      const unseen = mine.some((s) => s.reviewed && !s.fbSeen);
      return `<div class="item" data-act="open-task" data-id="${t.id}"><div class="ico ${t.type}">${TYPE[t.type].ico}</div>
        <div class="grow"><b>${esc(t.title)}</b><div class="muted small">${TYPE[t.type].label}${ps.length > 1 ? ` · ${done}/${ps.length} phần` : ''}${t.due ? ' · hạn ' + esc(t.due.split('-').reverse().join('/')) : ''}</div></div>
        ${unseen ? '<span class="tag ok">Có nhận xét</span>' : done >= ps.length ? '<span class="tag ok">Đã nộp</span>' : done ? '<span class="tag warn">Còn thiếu</span>' : '<span class="tag new">Chưa làm</span>'}</div>`;
    }).join('') : '<div class="center muted" style="padding:24px">Chưa có bài tập nào. Thầy sẽ gửi sớm thôi!</div>'}</div></div>`;
}
const vnDate = (ms) => new Date(ms).toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });
function gradedHTML(d) {
  const g = d.subs.filter((s) => s.done || s.docLink).sort((a, b) => (b.gradedAt || b.reviewedAt || b.at) - (a.gradedAt || a.reviewedAt || a.at));
  if (!g.length) return '';
  return `<h2>Bài đã chấm</h2><div class="card list">${g.map((s) => {
    const t = d.tasks.find((x) => x.id === s.tid);
    const title = t ? t.title + (partsOf(t).length > 1 ? ' – ' + partName(t, s.part) : '') : 'Bài tập';
    return `<div class="item graded"><div class="ico">✅</div><div class="grow"><b>${esc(title)}</b>${s.score ? ` <span class="tag ok">${esc(s.score)}</span>` : ''}
      <div class="muted small">Nộp ngày ${vnDate(s.at)}</div>
      ${s.note ? `<div class="small" style="margin-top:4px">💬 ${esc(s.note)}</div>` : ''}</div>
      ${s.docLink ? `<a class="btn sm pri" href="${esc(s.docLink)}" target="_blank" rel="noopener">Xem bài sửa</a>` : ''}</div>`;
  }).join('')}</div>`;
}
function subBlock(t, s) {
  if (!s) return '';
  const body = s.kind === 'text' ? `<div style="white-space:pre-wrap">${esc(s.text)}</div>`
    : s.aid ? `<audio controls preload="none" src="${audioUrl(s.aid)}"></audio>` : '<div class="muted small">🗑 File ghi âm đã được thầy xoá sau khi chấm.</div>';
  const fb = s.reviewed ? `<div class="fb ${s.fbSeen ? '' : 'unseen'}"><b>👨‍🏫 Thầy nhận xét</b>${s.score ? ` · <span class="tag ok">${esc(s.score)}</span>` : ''}
      ${t.type === 'pron' && s.marks && s.marks.length ? `<div class="small" style="margin:4px 0">Những từ được tô đỏ trong đoạn văn là từ bạn cần đọc lại.</div>` : ''}
      ${s.note ? `<div style="margin-top:4px">💬 ${esc(s.note)}</div>` : ''}
      ${s.comment ? `<div style="white-space:pre-wrap;margin-top:4px">${esc(s.comment)}</div>` : ''}
      ${s.docLink ? `<div style="margin-top:6px"><a class="btn sm pri" href="${esc(s.docLink)}" target="_blank" rel="noopener">📄 Xem bài sửa</a></div>` : ''}
      ${s.fbAid ? `<div class="small muted" style="margin-top:6px">Lời thầy:</div><audio controls preload="none" src="${audioUrl(s.fbAid)}"></audio>` : ''}</div>` : '<div class="muted small" style="margin-top:6px">⏳ Đang chờ thầy chấm</div>';
  return `<div class="sub"><div class="row sp small"><b>Bài bạn đã nộp</b><span class="muted">${ago(s.at)}${s.dur ? ' · ' + mmss(s.dur) : ''}</span></div>${body}</div>${fb}`;
}
/* ---- Gửi nhiều file cùng lúc ---- */
const natCmp = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
function bulkHTML(t) {
  const ps = partsOf(t); if (ps.length < 2) return '';
  const b = S.bulk && S.bulk.tid === t.id ? S.bulk : null;
  const opt = (sel) => `<option value="-1" ${sel === -1 ? 'selected' : ''}>— Không gửi —</option>` + ps.map((p) => `<option value="${p}" ${sel === p ? 'selected' : ''}>${esc(partName(t, p))}</option>`).join('');
  const rows = b ? b.items.map((it, i) => `<div class="bitem ${it.st}"><div class="row"><div class="grow small"><b>${esc(it.name)}</b> <span class="muted">· ${kb(it.size)}</span>
      ${it.err ? `<div class="bad-t">⚠️ ${esc(it.err)}</div>` : it.st === 'sent' ? '<div class="ok-t">✅ Đã gửi</div>' : it.st === 'sending' ? '<div class="muted">Đang gửi…</div>' : ''}</div>
      ${it.st === 'sent' ? '' : `<select data-act="bulk-part" data-i="${i}" style="width:auto;max-width:170px" ${b.busy ? 'disabled' : ''}>${opt(it.part)}</select>`}</div>
      ${it.st === 'sent' ? '' : `<audio controls preload="none" src="${it.url}"></audio>`}</div>`).join('') : '';
  const todo = b ? b.items.filter((it) => it.st !== 'sent' && it.part >= 0).length : 0;
  return `<div class="card bulk"><b>📎 Gửi nhiều file cùng lúc</b>
    <div class="small muted" style="margin-top:4px">Chọn nhiều file ghi âm một lần. File được xếp theo tên: file đầu tiên vào ${esc(partName(t, ps[0]))}, file thứ hai vào ${esc(partName(t, ps[1]))}… Bạn có thể đổi câu trước khi gửi.</div>
    <div class="row" style="margin-top:10px"><label class="btn sm ${b && b.busy ? 'disabled' : ''}">📂 Chọn file<input type="file" multiple accept="audio/*,.m4a,.mp3,.aac,.wav,.ogg,.opus,.amr" data-act="bulk-file" hidden></label>
      ${b ? `<span class="grow"></span><button class="link small" data-act="bulk-clear" ${b.busy ? 'disabled' : ''}>Huỷ</button>` : ''}</div>
    ${rows}
    ${b && todo ? `<button class="btn ok block" style="margin-top:10px" data-act="bulk-send" ${b.busy ? 'disabled' : ''}>${b.busy ? `Đang gửi ${b.done}/${b.total}…` : `📤 Gửi ${todo} file`}</button>` : ''}</div>`;
}
function bulkPick(files) {
  const t = S.d.tasks.find((x) => x.id === S.tid); if (!t || !files.length) return;
  const ps = partsOf(t);
  (S.bulk && S.bulk.items || []).forEach((it) => URL.revokeObjectURL(it.url));
  const items = [...files].sort((a, b) => natCmp(a.name, b.name)).map((f, i) => {
    const big = f.size > 4 * 1024 * 1024;
    const blob = new Blob([f], { type: fileMime(f) });
    return { name: f.name, size: f.size, blob, url: URL.createObjectURL(blob), st: big ? 'err' : 'new',
      err: big ? 'File lớn hơn 4MB, không gửi được' : '', part: big ? -1 : (ps[i] ?? -1) };
  });
  // if a big file took a slot, re-assign remaining ones in order
  let k = 0; items.forEach((it) => { if (it.st !== 'err') it.part = ps[k++] ?? -1; });
  S.bulk = { tid: t.id, items, busy: false, done: 0, total: 0 };
  if (files.length > ps.length) toast(`Bài có ${ps.length} câu nên ${files.length - ps.length} file cuối sẽ không gửi. Bạn chọn câu lại nếu cần.`, 5000);
  studentHome();
}
async function bulkSend() {
  const b = S.bulk; if (!b || b.busy) return;
  const list = b.items.filter((it) => it.st !== 'sent' && it.part >= 0);
  const seen = new Set();
  for (const it of list) { if (seen.has(it.part)) { const t = S.d.tasks.find((x) => x.id === b.tid); return toast(`Có 2 file cùng chọn ${partName(t, it.part)}. Bạn đổi lại nhé.`, 5000); } seen.add(it.part); }
  Object.assign(b, { busy: true, done: 0, total: list.length }); studentHome();
  for (const it of list) {
    it.st = 'sending'; it.err = ''; studentHome();
    try {
      const qs = { kind: 'sub', tid: b.tid, part: it.part, dur: 0, up: '1' };
      const r = await fetch('/api/upload?' + new URLSearchParams(qs), { method: 'POST', headers: { 'Content-Type': it.blob.type || 'audio/mpeg' }, body: it.blob, credentials: 'same-origin' });
      const j = await r.json().catch(() => ({ error: r.status === 413 ? 'File quá lớn' : 'Mạng có vấn đề' }));
      if (!r.ok || j.error) throw new Error(j.error || 'Lỗi ' + r.status);
      it.st = 'sent'; URL.revokeObjectURL(it.url); delete S.pending[b.tid + '.' + it.part];
    } catch (e) { it.st = 'err'; it.err = e.message + ' – bấm Gửi để thử lại'; }
    b.done++;
  }
  b.busy = false;
  const fail = list.filter((it) => it.st === 'err').length;
  if (!fail) { toast(`✅ Đã nộp ${list.length} file! Giỏi lắm 🎉`); S.bulk = null; }
  else toast(`Đã gửi ${list.length - fail}/${list.length} file. ${fail} file lỗi, bạn bấm Gửi lại nhé.`, 6000);
  try { S.d = await api('sdata'); } catch {}
  studentHome();
}
function studentTask() {
  const d = S.d; const t = d.tasks.find((x) => x.id === S.tid);
  if (!t) { S.view = 'list'; return studentHome(); }
  const mine = (p) => d.subs.find((s) => s.tid === t.id && s.part === p);
  let parts = '';
  if (t.type === 'pron') {
    const s = mine(0);
    parts = `<div class="part"><div class="muted small" style="margin-bottom:6px">Đọc to, rõ đoạn văn sau rồi bấm Gửi:</div>
      ${readingHTML(t.text, s && s.marks)}${subBlock(t, s)}
      ${recHTML({ tid: t.id, part: 0 }, s ? '🎙 Ghi âm lại' : '🎙 Bắt đầu đọc')}</div>`;
  } else if (t.type === 'qa') {
    parts = t.questions.map((q, i) => { const s = mine(i); return `<div class="part"><div class="muted small">Câu ${i + 1}</div><div class="big" style="font-weight:700;margin-bottom:6px">${esc(q)}</div>
      ${subBlock(t, s)}
      ${recHTML({ tid: t.id, part: i }, s ? '🎙 Trả lời lại' : '🎙 Trả lời bằng giọng nói')}
      <details style="margin-top:10px"><summary class="link small" style="cursor:pointer">✍️ Hoặc viết câu trả lời</summary>
        <textarea id="ans-${i}" placeholder="Viết câu trả lời bằng tiếng Anh…" style="margin-top:8px">${s && s.kind === 'text' ? esc(s.text) : ''}</textarea>
        <button class="btn ok sm" style="margin-top:6px" data-act="s-text" data-part="${i}">📤 Gửi câu trả lời</button></details></div>`; }).join('');
  } else {
    parts = t.words.map((w, i) => { const s = mine(i); return `<div class="part"><div class="muted small">Từ ${i + 1}/${t.words.length}</div>
      <div class="word">${esc(w.word)}</div>${w.banned.length ? `<div class="banned"><span class="muted small" style="text-decoration:none;background:none;color:var(--muted)">Không được nói:</span>${w.banned.map((b) => `<span>${esc(b)}</span>`).join('')}</div>` : ''}
      ${subBlock(t, s)}${recHTML({ tid: t.id, part: i }, s ? '🎙 Mô tả lại' : '🎙 Ghi âm mô tả')}</div>`; }).join('');
  }
  APP.innerHTML = sHeader(d) + `<div class="wrap narrow"><button class="link" data-act="s-tab" data-v="list">← Danh sách bài</button>
    <div class="row" style="margin:10px 0"><div class="ico ${t.type}">${TYPE[t.type].ico}</div><div><h1 style="margin:0">${esc(t.title)}</h1><div class="muted small">${TYPE[t.type].label}${t.due ? ' · hạn ' + esc(t.due.split('-').reverse().join('/')) : ''}</div></div></div>
    ${t.type === 'taboo' ? '<div class="notice small">🎯 Mô tả từ bằng tiếng Anh để người nghe đoán được, <b>không được nói chính từ đó</b> và các từ bị gạch.</div>' : ''}
    ${t.note ? `<div class="card" style="white-space:pre-wrap">${esc(t.note)}</div>` : ''}${bulkHTML(t)}${parts}</div>`;
  recRestoreAll();
  if (d.subs.some((s) => s.tid === t.id && s.reviewed && !s.fbSeen)) api('sseen').catch(() => {});
}
function studentStreak() {
  const d = S.d; const st = d.streak; const ms = d.milestones || [];
  const next = ms.find((m) => m.days > st.cur);
  const prevDays = [...ms].reverse().find((m) => m.days <= st.cur)?.days || 0;
  const pct = next ? Math.round(((st.cur - prevDays) / (next.days - prevDays)) * 100) : 100;
  APP.innerHTML = sHeader(d) + `<div class="wrap narrow"><button class="link" data-act="s-tab" data-v="list">← Danh sách bài</button>
    <div class="card" style="margin-top:10px;text-align:center"><div style="font-size:64px">${st.today ? '🔥' : '🕯️'}</div>
      <div class="n" style="font-size:42px;font-weight:800">${st.cur} ngày liên tiếp</div>
      <div class="muted">${st.today ? 'Hôm nay đã nộp ✓' : 'Hôm nay chưa nộp – nộp 1 bài bất kỳ để giữ chuỗi!'}</div>
      <div class="row" style="justify-content:center;gap:20px;margin-top:10px"><div><b>${st.best}</b><div class="muted small">kỷ lục</div></div><div><b>${st.total}</b><div class="muted small">ngày đã nộp</div></div></div>
      ${next ? `<div style="margin-top:14px;text-align:left"><div class="row sp small"><span>Mốc tiếp theo: ${esc(next.badge)} <b>${next.days} ngày</b></span><span>còn ${next.days - st.cur} ngày</span></div><div class="bar" style="margin-top:6px"><i style="width:${pct}%"></i></div></div>` : '<div style="margin-top:10px">🏆 Bạn đã đạt mọi mốc!</div>'}</div>
    <div class="card"><h2>Huy hiệu & phần quà</h2>${ms.map((m) => {
      const got = st.best >= m.days; const given = d.awards && d.awards[m.days];
      return `<div class="ms ${got ? '' : 'off'}"><div class="b">${esc(m.badge)}</div><div class="grow"><b>${m.days} ngày${m.title ? ' – ' + esc(m.title) : ''}</b>
        ${m.prize ? `<div class="small">🎁 ${esc(m.prize)}</div>` : ''}</div>${given ? '<span class="tag ok">Đã nhận quà</span>' : got ? '<span class="tag pri">Đạt rồi!</span>' : ''}</div>`;
    }).join('')}</div>
    <div class="card"><h2>Bảng xếp hạng lớp</h2><table><tr><th>#</th><th>Học viên</th><th>Chuỗi</th><th>Kỷ lục</th></tr>
      ${d.board.slice(0, 20).map((b, i) => `<tr style="${b.me ? 'background:var(--pri2);font-weight:700' : ''}"><td>${['🥇', '🥈', '🥉'][i] || i + 1}</td><td>${esc(b.name)}${b.me ? ' (bạn)' : ''}</td><td>🔥 ${b.cur}</td><td>${b.best}</td></tr>`).join('')}</table></div></div>`;
}

/* ================= Teacher ================= */
function teacherAuth() {
  const setup = !S.boot.setup;
  APP.innerHTML = `<div class="wrap narrow"><div class="center" style="padding:30px 0 10px"><div style="font-size:48px">👨‍🏫</div><h1>${setup ? 'Tạo mật khẩu của thầy' : 'Thầy đăng nhập'}</h1>
    ${setup ? '<div class="muted">Lần đầu dùng trang mới: đặt mật khẩu để quản lý lớp và chấm bài.</div>' : ''}</div>
    <div class="card"><label class="f">Mật khẩu</label><input id="tpw" type="password" autocomplete="${setup ? 'new-password' : 'current-password'}">
    ${setup ? '<label class="f">Nhập lại mật khẩu</label><input id="tpw2" type="password" autocomplete="new-password">' : ''}
    <button class="btn pri block" style="margin-top:16px" data-act="${setup ? 'tsetup' : 'tlogin'}">${setup ? 'Tạo và vào trang' : 'Đăng nhập'}</button></div>
    <div class="center small"><a href="#" class="muted">← Trang học viên</a></div></div>`;
}
const T = {
  cls: (id) => S.d.classes.find((c) => c.id === id), stu: (id) => S.d.students.find((s) => s.sid === id), task: (id) => S.d.tasks.find((t) => t.id === id),
};
function teacherShell(body) {
  const d = S.d; const pending = d.subs.filter((s) => !s.done).length;
  const tabs = [['subs', `📥 Bài nộp${pending ? `<span class="pill">${pending}</span>` : ''}`], ['tasks', '📝 Bài tập'], ['classes', '👥 Lớp học'], ['streak', '🔥 Chuỗi & quà'], ['settings', '⚙️ Cài đặt']];
  APP.innerHTML = `<div class="top"><div class="in"><b class="grow">🎙 Nộp bài ghi âm · Thầy Bob</b><button class="btn sm" data-act="t-reload">↻</button></div>
    <div class="tabs">${tabs.map(([k, l]) => `<button class="${S.tab === k ? 'on' : ''}" data-act="t-tab" data-v="${k}">${l}</button>`).join('')}</div></div>
    <div class="wrap">${body}</div>`;
}
function teacherView() {
  const fn = { subs: tSubs, tasks: tTasks, classes: tClasses, streak: tStreak, settings: tSettings }[S.tab] || tSubs;
  teacherShell(fn()); recRestoreAll();
}

function tClasses() {
  const d = S.d;
  const list = d.classes.map((c) => {
    const sts = d.students.filter((s) => s.cid === c.id).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    const open = S.openCls === c.id;
    return `<div class="card"><div class="row sp"><div class="grow"><h3>${esc(c.name)} ${c.level ? `<span class="tag pri">${esc(c.level)}</span>` : ''}</h3>
      <div class="muted small">${sts.length} học viên</div></div>
      <button class="btn sm" data-act="cls-open" data-id="${c.id}">${open ? 'Ẩn' : 'Học viên'}</button>
      <button class="btn sm" data-act="cls-edit" data-id="${c.id}">Sửa</button><button class="btn sm bad" data-act="cls-del" data-id="${c.id}">Xoá</button></div>
      <div class="row" style="margin-top:10px"><div class="copy grow">${esc(SITE + '#lop=' + c.id)}</div><button class="btn sm" data-act="copy" data-text="${esc(SITE + '#lop=' + c.id)}">Copy link mời</button></div>
      ${open ? `<div class="hr"></div>${sts.length ? `<table><tr><th>Học viên</th><th>Chuỗi</th><th>Đã nộp</th><th></th></tr>${sts.map((s) => `<tr><td>${esc(s.name)}</td><td>🔥 ${s.streak.cur} <span class="muted small">(kỷ lục ${s.streak.best})</span></td>
        <td>${d.subs.filter((x) => x.sid === s.sid).length}</td><td style="text-align:right"><button class="btn sm" data-act="stu-ren" data-id="${s.sid}">Đổi tên</button> <button class="btn sm bad" data-act="stu-del" data-id="${s.sid}">Xoá</button></td></tr>`).join('')}</table>`
        : '<div class="muted small">Chưa có học viên. Gửi link mời ở trên vào nhóm lớp nhé.</div>'}` : ''}</div>`;
  }).join('');
  const e = S.edit && S.edit.kind === 'cls' ? T.cls(S.edit.id) || {} : {};
  return `<div class="grid2"><div><h2>Lớp học</h2>${list || '<div class="card center muted">Chưa có lớp nào. Tạo lớp đầu tiên ở khung bên cạnh.</div>'}</div>
    <div><div class="card"><h2>${e.id ? 'Sửa lớp' : 'Thêm lớp'}</h2>
      <label class="f">Tên lớp</label><input id="cname" type="text" placeholder="Ví dụ: Lễ tân tối T2-T4" value="${esc(e.name || '')}">
      <label class="f">Trình độ <span class="muted small">(không bắt buộc)</span></label><input id="clevel" type="text" placeholder="Ví dụ: A2" value="${esc(e.level || '')}">
      <div class="row" style="margin-top:14px"><button class="btn pri grow" data-act="cls-save" data-id="${e.id || ''}">${e.id ? 'Lưu' : '＋ Thêm lớp'}</button>${e.id ? '<button class="btn" data-act="cls-cancel">Huỷ</button>' : ''}</div></div>
    <div class="card"><h2>Link cho học viên</h2><div class="row"><div class="copy grow">${esc(SITE)}</div><button class="btn sm" data-act="copy" data-text="${esc(SITE)}">Copy</button></div>
      <label class="f">Mẫu tên học viên phải nhập</label><input id="nhint" type="text" value="${esc(d.settings.nameHint)}">
      <div class="muted small" style="margin-top:4px">Gõ có dấu hay không dấu, hoa hay thường đều vào cùng một tài khoản trong lớp.</div>
      <button class="btn sm" style="margin-top:8px" data-act="hint-save">Lưu mẫu tên</button></div></div></div>`;
}

function tTasks() {
  const d = S.d; const e = S.edit && S.edit.kind === 'task' ? S.edit.t : null;
  if (e) return tTaskForm(e);
  const list = d.tasks.map((t) => {
    const ps = partsOf(t);
    const sts = d.students.filter((s) => t.cids.includes(s.cid));
    const doneSt = sts.filter((s) => ps.every((p) => d.subs.some((x) => x.tid === t.id && x.sid === s.sid && x.part === p)));
    const anySt = sts.filter((s) => d.subs.some((x) => x.tid === t.id && x.sid === s.sid));
    const missing = sts.filter((s) => !anySt.includes(s));
    return `<div class="card"><div class="row"><div class="ico ${t.type}">${TYPE[t.type].ico}</div><div class="grow"><h3 style="margin:0">${esc(t.title)}</h3>
      <div class="muted small">${TYPE[t.type].label}${ps.length > 1 ? ' · ' + ps.length + ' phần' : ''} · ${t.cids.map((c) => esc((T.cls(c) || {}).name || '?')).join(', ')} · ${ago(t.created)}${t.due ? ' · hạn ' + esc(t.due.split('-').reverse().join('/')) : ''}</div></div></div>
      <div class="row" style="margin-top:10px"><span class="tag ok">Nộp đủ ${doneSt.length}/${sts.length}</span>${anySt.length > doneSt.length ? `<span class="tag warn">Nộp một phần ${anySt.length - doneSt.length}</span>` : ''}
        <span class="grow"></span><button class="btn sm" data-act="task-subs" data-id="${t.id}">Xem bài nộp</button><button class="btn sm" data-act="task-msg" data-id="${t.id}">📢 Tin nhắn</button>
        <button class="btn sm" data-act="task-edit" data-id="${t.id}">Sửa</button><button class="btn sm bad" data-act="task-del" data-id="${t.id}">Xoá</button></div>
      ${missing.length ? `<div class="small muted" style="margin-top:8px">Chưa nộp: ${missing.map((s) => esc(s.name)).join(', ')}</div>` : ''}
      ${S.msgTask === t.id ? `<div class="copy" style="margin-top:10px;white-space:pre-wrap">${esc(taskMsg(t))}</div><button class="btn sm" style="margin-top:6px" data-act="copy" data-text="${esc(taskMsg(t))}">Copy tin nhắn</button>` : ''}</div>`;
  }).join('');
  return `<div class="row sp"><h2>Bài tập</h2><button class="btn pri" data-act="task-new">＋ Giao bài mới</button></div>
    ${d.classes.length ? '' : '<div class="notice">Thầy cần tạo lớp trước (tab Lớp học) rồi mới giao bài được.</div>'}
    ${list || '<div class="card center muted">Chưa có bài tập nào.</div>'}`;
}
function taskMsg(t) {
  const lop = t.cids.length === 1 ? '#lop=' + t.cids[0] : '';
  return `📢 Bài mới: ${t.title} (${TYPE[t.type].label})${t.due ? '\n⏰ Hạn nộp: ' + t.due.split('-').reverse().join('/') : ''}\n👉 Vào nộp bài ghi âm tại: ${SITE}${lop}\nNộp mỗi ngày để giữ chuỗi 🔥 và nhận quà nhé!`;
}
function tTaskForm(e) {
  const d = S.d;
  const body = e.type === 'pron'
    ? `<label class="f">Đoạn văn cho học viên đọc</label><textarea id="ttext" style="min-height:160px" placeholder="Good evening, welcome to our restaurant. Do you have a reservation?">${esc(e.text || '')}</textarea>`
    : e.type === 'qa'
      ? `<label class="f">Câu hỏi <span class="muted small">(mỗi dòng một câu)</span></label><textarea id="tqs" style="min-height:160px" placeholder="What would you recommend for a guest who doesn't eat meat?\nHow do you handle a guest who complains about a cold dish?">${esc((e.questions || []).join('\n'))}</textarea>`
      : `<label class="f">Từ cần mô tả <span class="muted small">(mỗi dòng một từ. Từ cấm viết sau dấu hai chấm, cách nhau bằng dấu phẩy)</span></label>
         <textarea id="twords" style="min-height:160px" placeholder="receptionist: hotel, desk, check-in\nmenu: food, list, restaurant">${esc((e.words || []).map((w) => w.word + (w.banned.length ? ': ' + w.banned.join(', ') : '')).join('\n'))}</textarea>`;
  return `<div class="card" style="max-width:760px"><div class="row sp"><h2>${e.id ? 'Sửa bài tập' : 'Giao bài mới'}</h2><button class="btn sm" data-act="task-cancel">Huỷ</button></div>
    <label class="f">Loại bài</label><div class="types">${Object.entries(TYPE).map(([k, v]) => `<button class="${e.type === k ? 'on' : ''}" data-act="task-type" data-v="${k}"><div style="font-size:22px">${v.ico}</div><b>${v.label}</b><div class="muted small">${v.desc}</div></button>`).join('')}</div>
    <label class="f">Tên bài</label><input id="ttitle" type="text" value="${esc(e.title || '')}" placeholder="${e.type === 'pron' ? 'Đọc: Chào khách ở nhà hàng' : e.type === 'qa' ? 'Hỏi đáp: Phục vụ khách' : 'Taboo: Đồ dùng khách sạn'}">
    <label class="f">Giao cho lớp</label><div class="chk">${d.classes.map((c) => `<label><input type="checkbox" class="tcls" value="${c.id}" ${(e.cids || []).includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('') || '<span class="muted small">Chưa có lớp</span>'}</div>
    ${body}
    <label class="f">Lời dặn <span class="muted small">(không bắt buộc)</span></label><textarea id="tnote" style="min-height:60px">${esc(e.note || '')}</textarea>
    <label class="f">Hạn nộp <span class="muted small">(không bắt buộc)</span></label><input id="tdue" type="date" value="${esc(e.due || '')}" style="max-width:220px">
    <button class="btn pri block" style="margin-top:16px" data-act="task-save">${e.id ? 'Lưu thay đổi' : '📢 Giao bài và thông báo cho lớp'}</button></div>`;
}

function filteredSubs() {
  const d = S.d; const f = S.f;
  return d.subs.filter((s) => (!f.cls || s.cid === f.cls) && (!f.task || s.tid === f.task)
    && (f.st === 'all' || (f.st === 'todo' && !s.done) || (f.st === 'new' && !s.opened) || (f.st === 'done' && s.done)));
}
function tSubs() {
  const d = S.d; const subs = filteredSubs(); const f = S.f;
  const pct = Math.min(100, Math.round((d.bytes / d.cap) * 100));
  const doneWithFiles = d.subs.filter((s) => s.done && (s.aid || s.fbAid));
  const cards = subs.slice(0, 80).map((s) => {
    const t = T.task(s.tid); const st = T.stu(s.sid); if (!t) return '';
    const marks = S.marks[s.id] || s.marks || [];
    let prompt = '';
    if (t.type === 'pron') prompt = `<div class="small muted" style="margin:6px 0 4px">Bấm vào từ học viên đọc sai để tô đỏ:</div>${readingHTML(t.text, marks, true).replace('class="reading', `data-sub="${s.id}" class="reading`)}`;
    else if (t.type === 'qa') prompt = `<div style="margin-top:6px"><b>${esc(t.questions[s.part] || '')}</b></div>`;
    else { const w = t.words[s.part] || { word: '?', banned: [] }; prompt = `<div style="margin-top:6px"><b class="big">${esc(w.word)}</b> ${w.banned.length ? `<span class="muted small">· cấm: ${w.banned.map(esc).join(', ')}</span>` : ''}</div>`; }
    const answer = s.kind === 'text' ? `<div class="sub" style="white-space:pre-wrap">✍️ ${esc(s.text)}</div>`
      : s.aid ? `<audio controls preload="none" src="${audioUrl(s.aid)}" data-open="${s.id}"></audio>` : '<div class="muted small">🗑 Đã xoá file ghi âm</div>';
    const stName = st ? st.name : '(đã xoá)';
    return `<div class="subcard ${s.done ? 'done' : ''}" id="sub-${s.id}" data-sub-id="${s.id}" data-student="${esc(stName)}" data-task="${esc(t.title)}" data-part="${esc(partName(t, s.part))}">
      <div class="subhead">👤 <b>${esc(stName)}</b> · 📝 <b>${esc(t.title)}</b> – ${esc(partName(t, s.part))}</div>
      <div class="row"><input type="checkbox" data-act="sel" data-id="${s.id}" ${S.sel.has(s.id) ? 'checked' : ''}>
      <div class="grow"><b>${esc(st ? st.name : '(đã xoá)')}</b> <span class="muted small">· ${esc((T.cls(s.cid) || {}).name || '')}</span>
      <div class="small">${TYPE[t.type].ico} ${esc(t.title)} – ${esc(partName(t, s.part))} <span class="muted">· ${ago(s.at)}${s.dur ? ' · ' + mmss(s.dur) : ''}${s.upload ? ' · file gửi lên' : ''}</span></div></div>
      ${!s.opened ? '<span class="tag new">Mới</span>' : s.done ? '<span class="tag ok">Đã chấm</span>' : s.reviewed ? '<span class="tag pri">Đã nhận xét</span>' : ''}</div>
      ${prompt}${answer}
      <textarea id="cm-${s.id}" placeholder="Nhận xét cho học viên…" style="min-height:60px;margin-top:8px">${esc(s.comment || '')}</textarea>
      <div class="row" style="margin-top:6px"><input id="sc-${s.id}" type="text" placeholder="Điểm (vd 8/10)" value="${esc(s.score || '')}" style="max-width:150px">
        <button class="btn sm pri" data-act="rev-save" data-id="${s.id}">💾 Lưu nhận xét</button>
        <button class="btn sm ${s.done ? '' : 'ok'}" data-act="rev-done" data-id="${s.id}">${s.done ? '↩ Chưa chấm' : '✓ Đã chấm'}</button></div>
      ${s.fbAid ? `<div class="small muted" style="margin-top:8px">Lời thầy đã gửi:</div><audio controls preload="none" src="${audioUrl(s.fbAid)}"></audio>` : ''}
      <div class="fixbox"><div class="small"><b>📄 Gửi bài sửa cho ${esc(stName)}</b></div>
        <input id="dl-${s.id}" type="text" inputmode="url" placeholder="Link bài sửa (Google Doc)" value="${esc(s.docLink || '')}" style="margin-top:6px">
        <input id="nt-${s.id}" type="text" maxlength="300" placeholder="Ghi chú ngắn cho học viên" value="${esc(s.note || '')}" style="margin-top:6px">
        <div class="row" style="margin-top:6px"><button class="btn sm ok" data-act="fix-save" data-id="${s.id}">💾 Lưu bài sửa</button>
        ${s.docLink ? `<a class="link small" href="${esc(s.docLink)}" target="_blank" rel="noopener">Mở link ↗</a>` : ''}<span class="muted small">Lưu xong bài tự chuyển sang "Đã chấm".</span></div></div>
      <details style="margin-top:6px"><summary class="link small" style="cursor:pointer">🎙 ${s.fbAid ? 'Ghi lại lời nhận xét' : 'Nhận xét bằng giọng nói'}</summary>${recHTML({ kind: 'fb', id: s.id }, '🎙 Ghi âm nhận xét', false)}</details></div>`;
  }).join('');
  return `<div class="grid2"><div>
    <div class="card"><div class="row">
      <select id="fcls" data-act="filter" style="flex:1;min-width:130px"><option value="">Tất cả lớp</option>${d.classes.map((c) => `<option value="${c.id}" ${f.cls === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <select id="ftask" data-act="filter" style="flex:2;min-width:160px"><option value="">Tất cả bài</option>${d.tasks.map((t) => `<option value="${t.id}" ${f.task === t.id ? 'selected' : ''}>${TYPE[t.type].ico} ${esc(t.title)}</option>`).join('')}</select>
      <select id="fst" data-act="filter" style="flex:1;min-width:130px">${[['todo', 'Chưa chấm'], ['new', 'Chưa nghe'], ['done', 'Đã chấm'], ['all', 'Tất cả']].map(([k, l]) => `<option value="${k}" ${f.st === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <div class="row small" style="margin-top:10px"><span class="muted grow">${subs.length} bài${S.sel.size ? ` · đã chọn ${S.sel.size}` : ''}</span>
        <button class="link small" data-act="sel-all">Chọn tất cả</button>
        ${S.sel.size ? `<button class="btn sm" data-act="sel-done">✓ Đánh dấu đã chấm</button><button class="btn sm bad" data-act="sel-delfile">🗑 Xoá file</button>` : ''}</div></div>
    ${cards || '<div class="card center muted">Không có bài nộp nào ở mục này.</div>'}
    ${subs.length > 80 ? '<div class="muted small center">Đang hiện 80 bài đầu. Lọc theo lớp/bài để xem tiếp.</div>' : ''}</div>
    <div><div class="card"><h2>Dung lượng</h2><div class="meter"><i style="width:${pct}%;${pct > 80 ? 'background:var(--bad)' : ''}"></i></div>
      <div class="small muted" style="margin-top:6px">${kb(d.bytes)} / ${kb(d.cap)} (${pct}%)</div>
      <div class="small" style="margin-top:8px">Chấm xong thì xoá file cho nhẹ. Nhận xét viết và điểm vẫn được giữ lại.</div>
      <button class="btn bad block" style="margin-top:10px" data-act="delfile-done" ${doneWithFiles.length ? '' : 'disabled'}>🗑 Xoá file của ${doneWithFiles.length} bài đã chấm</button></div>
    <div class="card small muted">Mẹo: bấm <b>✓ Đã chấm</b> hoặc <b>💾 Lưu bài sửa</b> sau khi chấm. Học viên sẽ thấy thông báo "Thầy đã nhận xét" khi mở trang.</div></div></div>`;
}

function tStreak() {
  const d = S.d; const ms = S.msEdit || d.settings.milestones;
  const rows = d.classes.map((c) => {
    const sts = d.students.filter((s) => s.cid === c.id).sort((a, b) => b.streak.cur - a.streak.cur || b.streak.best - a.streak.best);
    if (!sts.length) return '';
    return `<div class="card"><h3>${esc(c.name)}</h3><div style="overflow-x:auto"><table><tr><th>#</th><th>Học viên</th><th>Chuỗi</th><th>Kỷ lục</th><th>Hôm nay</th>${d.settings.milestones.map((m) => `<th title="${esc(m.prize)}">${esc(m.badge)} ${m.days}</th>`).join('')}</tr>
      ${sts.map((s, i) => `<tr><td>${['🥇', '🥈', '🥉'][i] || i + 1}</td><td>${esc(s.name)}</td><td>🔥 ${s.streak.cur}</td><td>${s.streak.best}</td><td>${s.streak.today ? '✅' : '–'}</td>
        ${d.settings.milestones.map((m) => { const got = s.streak.best >= m.days; const given = d.awards[s.sid + ':' + m.days];
          return `<td>${got ? `<button class="btn sm ${given ? 'ok' : ''}" data-act="award" data-sid="${s.sid}" data-days="${m.days}" title="${given ? 'Đã trao quà – bấm để bỏ' : 'Bấm khi đã trao quà'}">${given ? '🎁 Đã trao' : 'Trao quà'}</button>` : '<span class="muted">–</span>'}</td>`; }).join('')}</tr>`).join('')}</table></div></div>`;
  }).join('');
  return `<div class="grid2"><div><h2>Bảng xếp hạng chuỗi ngày</h2><div class="muted small" style="margin-bottom:10px">Học viên nộp ít nhất 1 bài trong ngày (giờ Việt Nam) là giữ được chuỗi.</div>${rows || '<div class="card center muted">Chưa có học viên.</div>'}</div>
    <div><div class="card"><h2>Mốc & phần quà</h2><div class="small muted">Học viên đạt mốc sẽ nhận huy hiệu và thấy phần quà. Thầy bấm "Trao quà" khi đã trao.</div>
      ${ms.map((m, i) => `<div class="part" style="padding:10px"><div class="row"><input type="text" class="m-badge" value="${esc(m.badge)}" style="width:56px;text-align:center"><input type="number" class="m-days" value="${m.days}" min="1" style="width:80px"><span class="small">ngày</span><span class="grow"></span><button class="btn sm bad" data-act="ms-del" data-i="${i}">✕</button></div>
        <input type="text" class="m-title" value="${esc(m.title)}" placeholder="Tên huy hiệu" style="margin-top:6px"><input type="text" class="m-prize" value="${esc(m.prize)}" placeholder="Phần quà (vd: 1 ly trà sữa)" style="margin-top:6px"></div>`).join('')}
      <div class="row"><button class="btn sm" data-act="ms-add">＋ Thêm mốc</button><span class="grow"></span><button class="btn pri sm" data-act="ms-save">Lưu mốc</button></div></div></div></div>`;
}
function readMs() {
  return $$('.m-days').map((el, i) => ({ days: +el.value || 1, badge: $$('.m-badge')[i].value, title: $$('.m-title')[i].value, prize: $$('.m-prize')[i].value }));
}

function tSettings() {
  const d = S.d;
  return `<div class="card" style="max-width:560px"><h2>Đổi mật khẩu</h2><label class="f">Mật khẩu cũ</label><input id="pwo" type="password"><label class="f">Mật khẩu mới</label><input id="pwn" type="password">
    <button class="btn pri" style="margin-top:12px" data-act="pw-save">Đổi mật khẩu</button></div>
    <div class="card" style="max-width:560px"><h2>Thông tin</h2><div class="small">Bộ nhớ: ${kb(d.bytes)} / ${kb(d.cap)}. File ghi âm lưu trong kho Upstash miễn phí, mỗi file tối đa 4MB. Ghi âm trực tiếp trên trang khoảng 250KB/phút.</div>
    <div class="small" style="margin-top:6px">Link trang thầy: <b>${esc(SITE)}#thay</b></div>
    <button class="btn bad" style="margin-top:12px" data-act="tlogout">Đăng xuất</button></div>`;
}

/* ================= Events ================= */
async function reload() {
  if (isTeacherRoute()) { S.d = await api('tdata'); teacherView(); }
  else { S.d = await api('sdata'); studentHome(); }
}
const ACT = {
  async slogin() {
    const cid = $('#lcls').value, name = $('#lname').value;
    const r = await api('slogin', { cid, name }); S.boot.student = r.student; history.replaceState(null, '', '#'); await reload();
  },
  async slogout() { await api('slogout'); S.boot.student = null; S.d = null; studentLogin(); },
  async sseen() { await api('sseen'); await reload(); },
  'open-task'(el) { S.view = 'task'; S.tid = el.dataset.id; studentHome(); scrollTo(0, 0); },
  's-tab'(el) { S.view = el.dataset.v; studentHome(); scrollTo(0, 0); },
  async 's-text'(el) {
    const p = +el.dataset.part; const text = $('#ans-' + p).value;
    el.disabled = true; try { await api('sanswer', { tid: S.tid, part: p, text }); toast('✅ Đã gửi câu trả lời!'); await reload(); } finally { el.disabled = false; }
  },
  'bulk-send'() { return bulkSend(); },
  'bulk-clear'() { (S.bulk && S.bulk.items || []).forEach((it) => URL.revokeObjectURL(it.url)); S.bulk = null; studentHome(); },
  'rec-start'(el) { recStart(el.closest('.rec')); },
  'rec-stop'() { recStop(); },
  'rec-redo'(el) { const r = el.closest('.rec'); r._blob = null; delete S.pending[recKey(r)]; recShow(r, 'idle'); },
  'rec-send'(el) { recSend(el.closest('.rec')); },
  async tsetup() {
    const a = $('#tpw').value, b = $('#tpw2').value; if (a !== b) throw new Error('Hai mật khẩu không giống nhau');
    await api('setup', { pw: a }); S.boot.setup = true; await reload();
  },
  async tlogin() { await api('login', { pw: $('#tpw').value }); await reload(); },
  async tlogout() { await api('logout'); location.hash = ''; location.reload(); },
  't-tab'(el) { S.tab = el.dataset.v; S.edit = null; S.msEdit = null; teacherView(); },
  async 't-reload'() { await reload(); toast('Đã tải lại'); },
  async 'cls-save'(el) { await api('class.save', { id: el.dataset.id, name: $('#cname').value, level: $('#clevel').value }); S.edit = null; toast('✅ Đã lưu lớp'); await reload(); },
  'cls-edit'(el) { S.edit = { kind: 'cls', id: el.dataset.id }; teacherView(); },
  'cls-cancel'() { S.edit = null; teacherView(); },
  'cls-open'(el) { S.openCls = S.openCls === el.dataset.id ? '' : el.dataset.id; teacherView(); },
  async 'cls-del'(el) { const c = T.cls(el.dataset.id); if (!confirm(`Xoá lớp "${c.name}"? Học viên và bài nộp của lớp này cũng bị xoá.`)) return; await api('class.del', { id: c.id }); await reload(); },
  async 'stu-ren'(el) { const s = T.stu(el.dataset.id); const n = prompt('Tên mới', s.name); if (!n) return; await api('student.rename', { sid: s.sid, name: n }); await reload(); },
  async 'stu-del'(el) { const s = T.stu(el.dataset.id); if (!confirm(`Xoá học viên "${s.name}" và toàn bộ bài nộp?`)) return; await api('student.del', { sid: s.sid }); await reload(); },
  async 'hint-save'() { await api('settings.save', { nameHint: $('#nhint').value }); toast('✅ Đã lưu mẫu tên'); await reload(); },
  'task-new'() { S.edit = { kind: 'task', t: { type: 'pron', cids: S.d.classes.length === 1 ? [S.d.classes[0].id] : [] } }; teacherView(); },
  'task-edit'(el) { S.edit = { kind: 'task', t: JSON.parse(JSON.stringify(T.task(el.dataset.id))) }; teacherView(); },
  'task-cancel'() { S.edit = null; teacherView(); },
  'task-type'(el) { Object.assign(S.edit.t, collectTask()); S.edit.t.type = el.dataset.v; teacherView(); },
  async 'task-save'() {
    const r = await api('task.save', { task: collectTask() }); S.edit = null; S.msgTask = r.task.id;
    await reload(); toast('✅ Đã giao bài. Học viên sẽ thấy thông báo khi mở trang. Copy tin nhắn để gửi vào nhóm lớp.', 5000);
  },
  async 'task-del'(el) { const t = T.task(el.dataset.id); if (!confirm(`Xoá bài "${t.title}" và toàn bộ bài nộp của bài này?`)) return; await api('task.del', { id: t.id }); await reload(); },
  'task-msg'(el) { S.msgTask = S.msgTask === el.dataset.id ? null : el.dataset.id; teacherView(); },
  'task-subs'(el) { S.tab = 'subs'; S.f = { cls: '', task: el.dataset.id, st: 'all' }; teacherView(); },
  async copy(el) { try { await navigator.clipboard.writeText(el.dataset.text); toast('📋 Đã copy'); } catch { prompt('Copy đoạn này:', el.dataset.text); } },
  async 'rev-save'(el) {
    const id = el.dataset.id; const data = { id, comment: document.getElementById('cm-' + id).value, score: document.getElementById('sc-' + id).value };
    if (S.marks[id]) data.marks = S.marks[id];
    await api('sub.review', data); delete S.marks[id]; toast('✅ Đã lưu nhận xét'); await reload();
  },
  async 'fix-save'(el) {
    const id = el.dataset.id;
    const docLink = document.getElementById('dl-' + id).value.trim();
    const note = document.getElementById('nt-' + id).value;
    if (docLink && !/^https:\/\//i.test(docLink)) return toast('Link phải bắt đầu bằng https://');
    if (!docLink && !note.trim()) return toast('Dán link bài sửa hoặc viết ghi chú trước nhé');
    await api('sub.review', { id, docLink, note, done: true }); toast('✅ Đã lưu bài sửa · Đã chấm'); await reload();
  },
  async 'rev-done'(el) {
    const id = el.dataset.id; const s = S.d.subs.find((x) => x.id === id);
    const data = { id, comment: document.getElementById('cm-' + id).value, score: document.getElementById('sc-' + id).value, done: !s.done };
    if (S.marks[id]) data.marks = S.marks[id];
    await api('sub.review', data); delete S.marks[id]; await reload();
  },
  sel(el) { el.checked ? S.sel.add(el.dataset.id) : S.sel.delete(el.dataset.id); teacherView(); },
  'sel-all'() { const ids = filteredSubs().slice(0, 80).map((s) => s.id); const all = ids.every((i) => S.sel.has(i)); ids.forEach((i) => (all ? S.sel.delete(i) : S.sel.add(i))); teacherView(); },
  async 'sel-done'() { for (const id of S.sel) await api('sub.review', { id, done: true }); S.sel.clear(); await reload(); },
  async 'sel-delfile'() { if (!confirm(`Xoá file ghi âm của ${S.sel.size} bài đã chọn? Nhận xét viết vẫn giữ lại.`)) return; await api('sub.delfile', { ids: [...S.sel] }); S.sel.clear(); toast('🗑 Đã xoá file'); await reload(); },
  async 'delfile-done'() {
    const ids = S.d.subs.filter((s) => s.done && (s.aid || s.fbAid)).map((s) => s.id);
    if (!confirm(`Xoá file ghi âm của ${ids.length} bài đã chấm xong? Nhận xét viết vẫn giữ lại.`)) return;
    await api('sub.delfile', { ids }); toast('🗑 Đã xoá file, kho nhẹ hơn rồi'); await reload();
  },
  async award(el) { await api('award.toggle', { sid: el.dataset.sid, days: el.dataset.days }); await reload(); },
  'ms-add'() { const ms = readMs(); ms.push({ days: (ms.at(-1)?.days || 0) + 7, badge: '🎖️', title: '', prize: '' }); S.msEdit = ms; teacherView(); },
  'ms-del'(el) { const ms = readMs(); ms.splice(+el.dataset.i, 1); S.msEdit = ms; teacherView(); },
  async 'ms-save'() { await api('settings.save', { milestones: readMs() }); S.msEdit = null; toast('✅ Đã lưu các mốc'); await reload(); },
  async 'pw-save'() { await api('pw.change', { old: $('#pwo').value, pw: $('#pwn').value }); toast('✅ Đã đổi mật khẩu'); $('#pwo').value = $('#pwn').value = ''; },
};
function collectTask() {
  const t = S.edit.t; const g = (id) => ($('#' + id) ? $('#' + id).value : undefined);
  const out = { ...t, title: g('ttitle') ?? t.title, note: g('tnote') ?? t.note, due: g('tdue') ?? t.due, cids: $$('.tcls').length ? $$('.tcls').filter((c) => c.checked).map((c) => c.value) : t.cids };
  if ($('#ttext')) out.text = g('ttext');
  if ($('#tqs')) out.questions = g('tqs').split('\n').map((s) => s.trim()).filter(Boolean);
  if ($('#twords')) out.words = g('twords').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [w, b = ''] = l.split(/[:：]/); return { word: w.trim(), banned: b.split(/[,，;]/).map((x) => x.trim()).filter(Boolean) }; });
  return out;
}

document.addEventListener('click', (ev) => {
  const w = ev.target.closest('.reading.mark .w');
  if (w) {
    const box = w.closest('.reading'); const id = box.dataset.sub; const n = +w.dataset.w;
    const s = S.d.subs.find((x) => x.id === id); const set = new Set(S.marks[id] || s.marks || []);
    set.has(n) ? set.delete(n) : set.add(n); S.marks[id] = [...set].sort((a, b) => a - b); w.classList.toggle('bad');
    return;
  }
  const el = ev.target.closest('[data-act]'); if (!el) return;
  const a = el.dataset.act; if (a === 'filter' || a === 'rec-file' || a === 'sel' || a === 'bulk-file' || a === 'bulk-part') return;
  if (el.tagName === 'LABEL' || ev.target.tagName === 'INPUT') return;
  if (ACT[a]) { ev.preventDefault(); run(ACT[a])(el); }
});
document.addEventListener('change', (ev) => {
  const el = ev.target; const a = el.dataset && el.dataset.act;
  if (a === 'rec-file') recFile(el.closest('.rec'), el.files[0]);
  else if (a === 'bulk-file') { bulkPick(el.files); el.value = ''; }
  else if (a === 'bulk-part' && S.bulk) { S.bulk.items[+el.dataset.i].part = +el.value; studentHome(); }
  else if (a === 'filter') { S.f = { cls: $('#fcls').value, task: $('#ftask').value, st: $('#fst').value }; S.sel.clear(); teacherView(); }
  else if (a === 'sel') run(ACT.sel)(el);
});
document.addEventListener('play', (ev) => {
  const id = ev.target.dataset && ev.target.dataset.open; if (!id) return;
  const s = S.d && S.d.subs.find((x) => x.id === id);
  if (s && !s.opened) { s.opened = true; api('sub.open', { id }).catch(() => {}); }
}, true);
document.addEventListener('keydown', (ev) => {
  if (ev.key !== 'Enter') return;
  if (ev.target.id === 'lname') run(ACT.slogin)();
  if (ev.target.id === 'tpw' || ev.target.id === 'tpw2') run(S.boot.setup ? ACT.tlogin : ACT.tsetup)();
});
window.addEventListener('hashchange', () => start());

async function start() {
  try { S.boot = await api('boot'); }
  catch (e) { APP.innerHTML = `<div class="center">⚠️ Không tải được trang: ${esc(e.message)}<br><button class="btn" onclick="location.reload()" style="margin-top:12px">Thử lại</button></div>`; return; }
  try {
    if (isTeacherRoute()) { if (S.boot.teacher) await reload(); else teacherAuth(); }
    else if (S.boot.student) await reload();
    else studentLogin();
  } catch (e) { toast('⚠️ ' + e.message, 5000); if (isTeacherRoute()) teacherAuth(); else studentLogin(); }
}
start();
