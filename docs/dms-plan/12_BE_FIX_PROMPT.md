# Prompt — Agent BACKEND: Fix sau rà soát (chạy TRƯỚC App)

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**.

---

Bạn là agent Backend dự án Đi tuyến (Lilog, nhánh DMS). Thực hiện đợt **chỉnh sửa sau rà soát** theo `docs/dms-plan/11_FIX_PLAN_GATE30.md` — phần PHẦN BE (FIX-BE-1, FIX-BE-2). KHÔNG build tính năng mới, KHÔNG đổi shape API.

## 0. Chuẩn bị
- Đọc `docs/dms-plan/11_FIX_PLAN_GATE30.md` + `REVIEW_BE.md` (đặc biệt §2) + `REVIEW_APP.md` (mục 4 — yêu cầu từ phía App).
- Xác nhận `git branch --show-current` = DMS.

## Việc 1 — FIX-BE-1: Bổ sung addendum shape đơn hàng (C4, tài liệu — KHÔNG sửa code)
- Đọc code thực tế `bt.saleman/create_order` và `bt.saleman/preview` trong `modules/btnet/models/bt.saleman.js` (+ model `sale.order` nếu cần).
- Viết thêm mục **§2.12 `bt.saleman/preview`** và **§2.13 `bt.saleman/create_order`** vào `docs/dms-plan/REVIEW_BE.md`, đúng format các mục §2.x hiện có: request body từng field (bắt buộc/tuỳ chọn), response `result` từng field, hành vi idempotency (header `Idempotency-Key`), các field combo/promotion/availability mà App đang đọc (đối chiếu `REVIEW_APP.md` §2 dòng create_order).
- Tuyệt đối ghi theo CODE THỰC TẾ, không chép từ tài liệu cũ.

## Việc 2 — FIX-BE-2: Verify hỗ trợ F9 phía server (chỉ verify + bổ sung test)
- Xác nhận `rt.visit/open` nhận `checkin_type` từ payload App và `_bridge_checkin()` ghi đúng `checkin_type` vào `bt_saleman_checkin` (để K5 đếm được vnpost_xa khi check-in qua visit_flow).
- Xác nhận `sync_bootstrap.rules` trả `required_steps=["checkin","checkout"]`, `checkin_camera_only`, `checkin_photo_max_age_sec`.
- Nếu CHƯA có test cho ca "check-in vnpost_xa qua rt.visit/open → bridge ghi đúng loại → kpi_report K5 đếm được" → BỔ SUNG test (không đổi code shape; nếu phát hiện bridge KHÔNG truyền checkin_type thì đây là bug nhỏ — sửa kèm test, commit riêng).

## Việc 3 — Cập nhật báo cáo
- Cập nhật `REVIEW_BE.md`: thêm §2.12–2.13; đánh dấu mục liên quan `✅ ĐÃ FIX <commit>` nếu có sửa.

## DoD
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh toàn bộ; `npm run lint` sạch.
- Commit: `docs(review): addendum shape preview/create_order (FIX-BE-1)` và (nếu có) `fix(visit): bridge checkin_type + test K5 qua visit_flow (FIX-BE-2)`. Đẩy nhánh DMS.
- Kết thúc: tóm tắt việc đã làm + xác nhận shape §2.12–2.13 sẵn sàng cho App đối chiếu.
