# nop-bai-ghi-am

Trang nộp bài ghi âm của thầy Bob — https://nop-bai-ghi-am.vercel.app

- Giao diện: `public/` (index.html, app.css, app.js)
- API (Vercel Functions, Node ESM): `api/`
- Dữ liệu: Upstash Redis (biến môi trường KV_REST_API_URL, KV_REST_API_TOKEN), khoá bắt đầu bằng `nopv2:`
- Trang thầy: `/#thay` · Link lớp cho học viên: `/#lop=<mã lớp>`

## Lối chấm bài cho Claude
`/api/grader` chỉ bật khi Vercel có biến môi trường `GRADER_TOKEN`. Xoá biến này (rồi deploy lại) là tắt hẳn lối này.
