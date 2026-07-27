# ADR-0002 — Canonical entity "Khu vực" (bt_region) + ngoại lệ integer PK

- **Trạng thái:** Accepted
- **Ngày:** 2026-07-14
- **Bối cảnh dự án:** App BTNET Member — `btnet-member-app/docs/PLAN_btnet_member_app.md` §3.5
- **Người duyệt:** Arch Lead

## Bối cảnh

BRD phân loại nội dung theo 2 trục **Khu vực (tỉnh) × Nhóm thành viên**: khu vực quyết định tập SKU được bán + tồn theo tỉnh; nhóm quyết định giá & tỉ lệ tích điểm; giá tách theo cả (khu vực × nhóm) — khuyến nghị 2 tỉnh × 4 nhóm = 8 bảng giá. Một thành viên có thể thuộc **nhiều khu vực** (nhiều-nhiều) và đổi khu vực trong app.

lilog **chưa có** "khu vực/tỉnh" như một chiều catalog first-class.

## Quyết định

Tạo **canonical entity mới `bt_region`** do module `btnet` sở hữu (Hard Rule #9 — mỗi entity đúng 1 owner), cùng 3 bảng ánh xạ. **KHÔNG dựng cơ chế giá mới** — bảng giá Khu vực×Nhóm chỉ **ánh xạ sang `sale_price`** (price list) sẵn có.

| Bảng | Vai trò |
|---|---|
| `bt_region` | Khu vực/tỉnh; giữ `storer_id` (owner đơn hàng) + `warehouse_id` (tồn theo tỉnh) |
| `bt_region_product` | Danh mục theo khu vực (SKU bán ở tỉnh nào) + trạng thái/tồn |
| `bt_member_region` | Thành viên × khu vực (nhiều-nhiều) |
| `bt_region_group_price` | (khu vực × nhóm) → `sale_price_id`; hiệu lực theo thời gian (`from_date`/`to_date`) |

**Phân giải khi member mở app:** nhóm (từ `bt_member_account.group_id`) + khu vực đang chọn (`current_region_id`) → `bt_region_group_price` khớp (region, group) đang hiệu lực → `sale_price` + `storer` (owner) từ `bt_region`. Catalog = SKU trong `bt_region_product` (hoặc theo price list của storer) đang kinh doanh và có dòng giá.

## Ngoại lệ được duyệt: integer PK (thay vì UUID)

Rule chung (`common/database.md`) yêu cầu **UUID PK** cho bảng mới. **Ngoại lệ có chủ đích:** các bảng `bt_region*` + `bt_member_*` dùng **integer PK** (`id: 'id'` serial) để **nhất quán FK** với toàn hệ lilog hiện hữu (`account`, `wh_customer`, `product`, `sale_price`, `sale_customer_group` đều integer PK). Ép UUID sẽ tạo FK hỗn hợp integer/UUID, phá vỡ join và lệch convention của module `btnet`.

- Áp dụng convention module: `snake_case`, `timestamptz` cho `created_at`/`updated_at`, FK + `created_at` có index, migration idempotent (`IF NOT EXISTS`).

## Hệ quả

- Thêm entity mới ⇒ ADR này là điều kiện được duyệt trước khi tạo schema.
- Dữ liệu `bt_region_product` / `bt_region_group_price` / `bt_member_region` **nạp qua ETL/import từ ERP/DMS** (Pipeline = Code) — nếu từ nguồn ngoài thì thêm 4 source-tracking fields + `external_id` để import idempotent. KHÔNG nhập tay.
- Facade catalog/cart chỉ orchestration + shaping; logic giá vẫn ở `sale.price`/`sale.order`.
