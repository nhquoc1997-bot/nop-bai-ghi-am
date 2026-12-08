// Serve a stored recording with Range support (needed for iPhone Safari).
import { redis, k, send } from './_lib.js';

export default async function handler(req, res) {
  try {
    const id = new URL(req.url, 'http://x').searchParams.get('id') || '';
    if (!/^[A-Za-z0-9_-]{10,40}$/.test(id)) return send(res, 400, { error: 'bad id' });
    const val = await redis('GET', k('audio:' + id));
    if (!val) return send(res, 404, { error: 'File đã bị xoá' });
    const i = val.indexOf('|');
    const mime = val.slice(0, i);
    const buf = Buffer.from(val.slice(i + 1), 'base64');
    res.setHeader('Content-Type', mime);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
    if (range) {
      let start = range[1] === '' ? buf.length - Number(range[2]) : Number(range[1]);
      let end = range[1] !== '' && range[2] !== '' ? Number(range[2]) : buf.length - 1;
      start = Math.max(0, start); end = Math.min(end, buf.length - 1);
      if (start > end) { res.statusCode = 416; res.setHeader('Content-Range', `bytes */${buf.length}`); return res.end(); }
      res.statusCode = 206;
      res.setHeader('Content-Range', `bytes ${start}-${end}/${buf.length}`);
      res.setHeader('Content-Length', end - start + 1);
      return res.end(buf.subarray(start, end + 1));
    }
    res.statusCode = 200;
    res.setHeader('Content-Length', buf.length);
    res.end(buf);
  } catch (e) {
    console.error(e);
    send(res, 500, { error: e.message });
  }
}
