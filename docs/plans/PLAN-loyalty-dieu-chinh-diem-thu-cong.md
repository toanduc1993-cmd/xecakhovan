# Spec — Loyalty: Điều chỉnh điểm thủ công + Import

## Bối cảnh
Module `loyalty` hiện tích/trừ điểm tự động qua `worker.js` (đơn hàng, trả hàng) và
scheduler (sinh nhật, ngày thành lập). Chưa có cách cho người vận hành **điều chỉnh
điểm thủ công** cho từng thành viên, cũng như **import hàng loạt** điều chỉnh điểm.

Permission `loyalty_adjust` (`auth.ADJUST` — "Điều chỉnh điểm thủ công") đã khai báo
sẵn trong [auth.js](../../modules/loyalty/auth.js) nhưng chưa được dùng ở đâu.

## Mục tiêu (Scope)
1. Điều chỉnh điểm thủ công của **từng thành viên** qua UI (cộng/trừ, kèm ghi chú).
2. Import **hàng loạt** điều chỉnh điểm qua file Excel (tái dùng cơ chế import sẵn có
   của `system:import`).

Ngoài scope: không tạo bảng mới, không đổi data zone, không thêm integration pattern.
Toàn bộ ghi điểm vẫn đi qua `lib/ledger.js#award_points` (append-only ledger + FEFO +
recompute tier) — không ghi thẳng vào `loyalty_point_transaction`.

## Thiết kế

### Model service `loyalty.point.adjustment` (tableless)
File mới: `modules/loyalty/models/loyalty.point.adjustment.js`.

- **Không có bảng riêng** — override `init()/sync()/_drop()` thành no-op (giống view
  model `loyalty.member.points`). Mọi ghi nhận đi qua `ledger.award_points` với
  `reason = REASONS.MANUAL_ADJUST`, `matures_at = null` (khả dụng ngay).
- `permissions()`: `{ read: MEMBER_VIEW, write: ADJUST, import: ADJUST, adjust: ADJUST, delete: false }`.
- `adjust({ owner, customer, point_type, points, note, expires_at })` — gọi qua RPC
  `EXECUTE` từ modal "Điều chỉnh điểm" trên màn hình thành viên (ids đã biết).
- `_import(row)` — cho luồng `common-import`; row Excel theo **mã**:
  `customer_code, owner_code, point_type_code, points, note, expires_at`.
- `importable_fields()` — khai báo cột import + cột mẫu cho wizard.
- Cả 2 đường đều validate: `wh.storer.user.has_access(owner)` (multi-tenant), point_type
  thuộc owner hoặc global, `points` khác 0 và hữu hạn.

### Wiring
- Thêm `'loyalty.point.adjustment'` vào `models[]` của [index.js](../../modules/loyalty/index.js).
- Thêm route + nav `loyalty-import` (render `system:import` cho model trên), gắn quyền `ADJUST`.
- `controller.js`: thêm `importView` mirror `sale.controller.import`.

### UI
- `views/members/list.pug`: nút "Điều chỉnh" mỗi dòng (mở modal el-dialog) + link "Import điểm"
  ở subheader (chỉ hiện khi `is_manager`/có quyền adjust).
- `views/members/detail.pug`: nút "Điều chỉnh" mỗi dòng số dư (point_type đã biết),
  reload balances + lịch sử giao dịch sau khi lưu.
- Modal gọi `$fn.model.execute('loyalty.point.adjustment', 'adjust', [payload])`.

## Tính đúng đắn / lưu ý
- **Idempotency**: điều chỉnh thủ công & import KHÔNG có khoá idempotency (mỗi lần là một
  hành động chủ đích). UI khoá nút khi đang submit; import chạy lại file sẽ cộng lại —
  nêu rõ trong help.
- Trừ điểm (points < 0) chịu kiểm tra số dư khả dụng trong `award_points` (FEFO).
- `MANUAL_ADJUST` đã nằm trong công thức `ytd_earned` (xét hạng) — điều chỉnh tay ảnh
  hưởng hạng đúng như thiết kế hiện hữu.

## Test
- Unit: `adjust` cộng/trừ, reject points=0, reject owner không có quyền, point_type sai owner.
- Tenant isolation: user của storer A không adjust được member của storer B.
- `_import`: resolve theo code, reject mã không tồn tại.
