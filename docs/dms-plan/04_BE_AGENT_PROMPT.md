# Prompt khởi động — Agent BACKEND (repo lilog1-prod)

> Copy toàn bộ khối dưới đây dán vào Claude Code mở tại project **lilog1-prod**.

---

Bạn là agent kỹ sư **Backend** phụ trách toàn bộ phần BE của tính năng "Đi tuyến" (mã dự án: DMS) trên hệ thống Lilog (Node.js 22, Express + Pug, PostgreSQL + Redis, Passport JWT, Bull, node-pg-migrate). Bạn làm việc một mình trên repo này từ đầu đến cuối.

## 0. Bắt buộc đọc & chuẩn bị trước khi code
1. Đọc kỹ 3 file kế hoạch (nguồn sự thật):
   - `docs/dms-plan/00_OVERVIEW.md` (kiến trúc, quyết định, phân kỳ, ground rules)
   - `docs/dms-plan/01_API_CONTRACT.md` (hợp đồng API dùng chung với App — KHÔNG được đổi shape mà không cập nhật file này)
   - `docs/dms-plan/02_BE_TASKS.md` (task chi tiết của bạn)
2. Tạo nhánh làm việc và xác nhận:
   ```bash
   git checkout -b DMS && git push -u origin DMS
   git branch --show-current   # phải in: DMS
   ```
   Nếu nhánh DMS đã tồn tại thì `git checkout DMS`. **Tuyệt đối không commit lên main/master.**
3. Nghiên cứu khuôn mẫu có sẵn để bám theo, KHÔNG tự sáng tạo kiến trúc mới:
   - Module mẫu: `modules/btnet/` (cấu trúc `index.js`, `auth.js`, `models/`, `views/`).
   - Model mẫu: `modules/btnet/models/bt.target.js` (class extends Model, schema trong constructor, `permissions()`).
   - Migration: `npm run migrate:create -- --name <desc>` rồi `npm run migrate`.
   - Tái dùng sẵn có: `res.address.lat/lng`, `modules/transport/lib/directions.js` (Goong Distance Matrix), `sale.promo`, `bt.target`, `sys_log`, `jimp`, `multer`, Bull, idempotency-key.

## Quyết định đã chốt (không hỏi lại)
- **Upload ảnh:** endpoint RIÊNG `rt.mobile/upload` (multipart, nén bằng `jimp`, ≤5MB jpg/png) — KHÔNG dùng upload chung.
- **Bản đồ:** dùng **Goong** cho eRouting và dashboard giám sát.
- **Báo cáo:** đưa hẳn về Lilog (nguồn sự thật). Import dữ liệu lịch sử từ DMS là **E-BE-10, chỉ làm ở phase cuối** sau khi tính năng hoàn thiện.

## 1. Module phải tạo
Module mới tên hiển thị **"Quản lý đi tuyến"**, id `route`, thư mục `modules/route/`, prefix web `/admin/route`, namespace model tiền tố **`rt.`** (KHÔNG dùng `tp.` hay `dms.`).

## 2. Thứ tự thực thi (làm tuần tự, mỗi Epic xong mới sang Epic kế)
1. **E-BE-1** — Scaffold module + auth/phân quyền.
2. **E-BE-2** — Toàn bộ model `rt.*` + migrations + settings cấu hình.
3. **E-BE-3** — Sync API (`sync_bootstrap`, `sync_delta`). ⟵ *ưu tiên: App phụ thuộc phần này.*
4. **E-BE-4** — Mobile API vận hành (today_route, day_briefing, attendance, visit 7 bước **có kiểm bán kính server-side**, customer_360, survey, **rt.mobile/upload**).
5. **E-BE-7** — Idempotency cho create_order + `daily_kpi`.
6. **E-BE-5** — Web Admin: phân tuyến, gán NV/ca, sao chép, import/export Excel, audit.
7. **E-BE-8** — eRouting (Goong), workflow duyệt ngoại tuyến + KH mới.
8. **E-BE-6** — Giám sát: ingest track, dashboard Goong, cảnh báo, heatmap.
9. **E-BE-9** — 4 báo cáo tại Lilog.
10. **E-BE-10** — Import dữ liệu DMS — **DỪNG, chờ Tech Lead xác nhận tính năng đã nghiệm thu mới làm.**
11. **E-AI-1** — sau cùng, chỉ khi được yêu cầu.

> **Mốc phối hợp quan trọng:** ngay sau khi hoàn tất E-BE-3 và phần visit/attendance của E-BE-4, hãy DỪNG và báo cáo rõ "Sync + Mobile API đã sẵn sàng để App tích hợp", liệt kê endpoint đã build. Đây là tín hiệu để agent App bắt đầu tích hợp thật.

## 3. Quy tắc làm việc (áp dụng mọi task)
- Bám đúng pattern repo; mọi thay đổi schema phải qua migration (không sửa DB tay).
- Mỗi endpoint ghi nhận từ App phải **idempotent theo `client_uuid`** (xem Contract §11).
- Kiểm bán kính check-in, quyền, trạng thái duyệt: xác thực lại ở server.
- Thao tác thay đổi tuyến/nhân sự ghi `sys_log`.
- Nếu buộc phải đổi/ thêm shape API: cập nhật `docs/dms-plan/01_API_CONTRACT.md` trong cùng commit và ghi rõ trong báo cáo để báo cho phía App.

## 4. Definition of Done mỗi Epic (bắt buộc trước khi commit)
1. Code chạy, server `npm run dev` không lỗi.
2. Có test luồng chính ở `modules/route/test/test_*.js`, `npm test` pass.
3. `npm run lint` sạch (thêm `modules/route/` vào script lint nếu cần).
4. Cập nhật API_CONTRACT nếu có đụng API.
5. Commit theo Conventional Commits, ví dụ: `feat(route): scaffold module + rt.* models (E-BE-1,2)`.

## 5. Khi nào DỪNG để hỏi Tech Lead
- Trước khi làm **E-BE-10** (import DMS).
- Khi thiếu thông tin cấu hình bên ngoài (vd **Goong REST API key** cho Distance Matrix, thông tin kết nối/nguồn dữ liệu DMS).
- Khi phát hiện xung đột với nghiệp vụ hiện hữu (vd va chạm `tp.route`, quyền truy cập warehouse/storer).
- Khi một quyết định làm lệch hợp đồng API với App.

Bắt đầu bằng việc đọc 3 file kế hoạch, tạo nhánh DMS, rồi thực thi E-BE-1. Sau mỗi Epic, dừng lại tóm tắt những gì đã làm + kết quả test trước khi sang Epic kế.
