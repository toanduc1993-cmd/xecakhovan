# FIX PLAN sau rà soát — scope DMS, trước Evaluation Gate 30/06

> Nguồn: `REVIEW_SUMMARY.md` (C1–C8) + `REVIEW_BE.md` + `REVIEW_APP.md`. Nhánh: **DMS** cả 2 repo.
> **Quyết định Qa (ĐÃ CHỐT):** mọi lối check-in tại điểm bán đều mở **visit_flow 7 bước**; swipe KHÔNG tự check-in. Check-in nhanh không ảnh bị loại bỏ.
> **Ngoài phạm vi đợt này:** C5 (20 test fail `modules/api`/`modules/system` — lỗi pre-existing ngoài nhánh DMS, giao chủ module xử lý song song).

## Thứ tự thực hiện
```
1) BE  FIX-BE-1 (addendum create_order)  ← chạy trước, App cần đối chiếu
2) APP FIX-APP-1 (F9 + QD-09, việc chính) → FIX-APP-2 → FIX-APP-3 (→ FIX-APP-4 nếu còn thời gian)
3) DOCS FIX-DOC-1 (v2.2) — sau khi APP xong
Hạn khuyến nghị: BE 24/06 · APP 25/06 · QA thiết bị 27–28/06 · Gate 30/06
```

---

# PHẦN APP (`btnet-saleman`)

## Epic FIX-APP-1 — Nối F9 + giải xung đột QD-09  *(C1 + C2 · Lệch #1, #2, #3 · CHẶN)*
- **1.1** `checkin_step.dart`: ảnh chuyển từ "tuỳ chọn" → **BẮT BUỘC** (bỏ nhãn tuỳ chọn; nút tiếp tục/`_open` disabled khi `_photoPath == null`); giữ camera-only. Thêm **chọn loại điểm** (KH thường / GĐ bưu điện xã → `checkin_type=vnpost_xa`) như `customer_checkin_card` đang có.
- **1.2** `visit_service.openVisit`: gửi thêm **`photo_taken_at`** (thời điểm chụp) + **`checkin_type`**; context upload đổi `note` → **`checkin`**; giữ cơ chế `@file`/`@ref` outbox.
- **1.3** Route View (`route_screen.dart`): nút "Check-in" trên card → mở `VisitFlowScreen` (truyền customer/route_line); **swipe→visited bỏ hành vi tự check-in** → đổi thành mở visit_flow (hoặc bỏ gesture); cập nhật màu/`checkin_today`/progress sau khi flow đóng.
- **1.4** `CustomerDetailScreen`: lối check-in cũng mở visit_flow (lối vào DUY NHẤT theo QD-16); `customer_checkin_card` không còn là lối check-in độc lập (giữ code, có thể tái dùng UI bên trong checkin_step).
- **1.5** Test: widget test (a) chặn khi chưa chụp ảnh trong flow, (b) required_steps ép checkin+checkout, skip bước tuỳ chọn, (c) outbox đúng thứ tự upload→open→steps→close; cập nhật các test cũ của quick-checkin.
- **DoD:** `flutter analyze` 0 error/warning; `flutter test` pass; check-in qua flow tạo được bản ghi (BE không từ chối).

## Epic FIX-APP-2 — Dọn lối legacy  *(C3 · Lệch #4)*
- Card Home "Đi tuyến hôm nay" trỏ về **tab Hôm nay** (pilot); gỡ lối vào `TodayRouteScreen` legacy (đang gọi `rt.mobile/today_route` ngoài pilot — giữ code, ẩn nav).

## Epic FIX-APP-3 — Prod hardening  *(C6 · Lệch #6)*
- Tắt `usesCleartextTraffic` ở bản release (chuyển sang debug-only manifest/flavor cho BE local http dev).

## Epic FIX-APP-4 (tuỳ chọn) — Filter server-side  *(C7 · Lệch #5)*
- Filter nhóm KH (N3 GT/N4/Rượu) truyền `domains` vào `bt.saleman/customers` (vd `[['nhom_member','=','N4']]`), bật lại load-more khi lọc.

---

# PHẦN BE (`lilog1-prod`)

## Epic FIX-BE-1 — Addendum shape đơn hàng  *(C4 · không sửa code)*
- Đọc code thực tế `bt.saleman/create_order` + `preview` (modules/btnet/models/bt.saleman.js, sale.order) → ghi shape request/response **từng field** vào `REVIEW_BE.md` §2 (mục 2.12, 2.13), gồm cả header `Idempotency-Key`, các field combo/promotion App đang đọc.

## Epic FIX-BE-2 — Verify hỗ trợ F9 phía server  *(phòng hờ, chỉ verify)*
- Xác nhận `rt.visit/open` nhận `checkin_type` từ App và **bridge ghi đúng loại** vào `bt_saleman_checkin` (K5 đếm vnpost_xa qua flow); xác nhận rules sync trả `required_steps=["checkin","checkout"]` + `checkin_camera_only`. Nếu thiếu test cho ca `vnpost_xa qua visit_flow` → bổ sung test (không đổi shape).
- **DoD:** `npm test` phạm vi DMS xanh; lint sạch.

---

# DOCS

## Epic FIX-DOC-1 — Tài liệu hợp nhất v2.1 → v2.2  *(C8 · sau khi APP xong)*
- Cập nhật: shape `routes` (id string + day_of_week) & `kpi_report` (k1..k5 object) theo "code = chuẩn"; ghi nhận F9 bridge PA-A + QD-09 server đã implement; **Qa chốt** (check-in duy nhất qua visit_flow); trạng thái F1–F9 sau fix. *(Giao PM/Claude thực hiện.)*

---

## Cập nhật báo cáo sau khi fix
Mỗi agent sau khi xong: cập nhật `REVIEW_APP.md` / `REVIEW_BE.md` — đánh dấu các mục Lệch đã xử lý (`✅ ĐÃ FIX <commit>`), để REVIEW_SUMMARY còn lại đúng các mục phụ thuộc bên ngoài (D1–D6).
