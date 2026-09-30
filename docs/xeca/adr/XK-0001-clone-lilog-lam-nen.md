# ADR XK-0001 — Clone Lilog làm nền cho XECA Kho vận

- **Trạng thái:** Proposed (chờ Arch Lead duyệt)
- **Ngày:** 2026-09-28
- **Bối cảnh dự án:** XECA Kho vận — luồng giao nhận BTCOM → Sao Nghệ → VNPOST (URD `XECA-URD-3PL-SN` v1.2; nghiên cứu khả thi `docs/xeca/NCKT_XECA_KhoVan_Clone_Lilog.md`)
- **Người duyệt:** Arch Lead

## Bối cảnh

XECA cần một hệ thống thực thi vận chuyển và kho cho luồng 20 bước. Lilog (Liberico, repo `btnet-core`, nhánh `prod`) đã có sẵn:
- mô hình kho đa chủ hàng, lô/hạn dùng;
- vận đơn, chuyến, tài xế, xe;
- API JWT có idempotency, hàng đợi Bull, nhật ký `sys_log`.

Lilog BTCOM (hệ nguồn) cũng chạy trên chính codebase này. Nhờ vậy dữ liệu hai bên cùng ngôn ngữ mô hình: mã sản phẩm, lô, `wh.inventory`, `tp.order`.

## Quyết định

1. **Clone** repo Lilog (nhánh `prod`, commit `e12a5f4a`) thành repo `xeca-khovan`.
   - Giữ lịch sử git và remote `upstream` = `git@github.com:liberico-ai/btnet-core.git`.
   - Định kỳ merge bản vá bảo mật từ upstream.
2. **Tắt module bằng cấu hình** (`config.modules`), **không xoá thư mục**, để giảm xung đột khi merge upstream.
   - **Giữ:** `system`, `portal`, `assets`, `api`, `product`, `warehouse`, `transport`, `telegram`, `nofrontend`.
   - **Tắt:** mọi module còn lại (sale, purchase, accounting, report, route, kpi, btnet*, loyalty, oem, integ-*, …).
3. **Chỗ gọi chéo** từ module giữ lại sang module đã tắt được bọc `db.hasModel()`. Các guard này nên được PR ngược về upstream.
4. **Nghiệp vụ XECA viết trong module mới `modules/xeca-khovan`**, không sửa sâu `warehouse`/`transport`. Module mới dùng lại hạ tầng core (ORM, auth, API, queue) và danh mục master (`res.party`, `tp.driver`, `tp.vehicle`, `wh.storer`, `wh.warehouse`, `product`).
5. **Stack kế thừa Lilog:** Node.js 22, Express 4 + Pug, PostgreSQL, Redis, Bull, ajv. Đây là **ngoại lệ có chủ đích** so với chuẩn Fastify + Vue + Drizzle + Zod trong rule chung.
6. **Bảng mới của module `xeca-khovan`** theo chuẩn database:
   - PK `UUID` sinh ở tầng ứng dụng (`crypto.randomUUID()`);
   - `TIMESTAMPTZ`; `NUMERIC` cho số lượng/khối lượng;
   - DDL qua migration `node-pg-migrate`, có index cho FK và `created_at`.

   Bảng kế thừa từ Lilog giữ nguyên PK integer.
7. **Tắt worker đồng bộ `btcom_v3`** của module kho trong clone (`config.btcom_v3` không khai báo ⇒ worker không chạy), để tránh XECA đẩy nhầm dữ liệu sang BTCOM v3.
8. **App tài xế:** fork `shipperapp` (Flutter) thành app tài xế XECA. Repo riêng, ngoài phạm vi ADR này.

## Phương án bị loại

- **(B) Cho Sao Nghệ và XECA dùng chung Lilog BTCOM (URD v1.2).** Bị loại vì:
  - Lilog chỉ lọc theo chủ hàng, không lọc theo kho ở màn danh sách, đọc chi tiết và báo cáo tồn. Người dùng Sao Nghệ sẽ đọc được toàn bộ phiếu và tồn kho Hà Nội của BTCOM.
  - XECA không kiểm soát được release.
- **(C) Viết mới trên Fastify/Vue.** Bị loại vì mất khoảng 2–3 lần thời gian và không tận dụng được mô hình dữ liệu chung với Lilog BTCOM.
- **(D) Xây trên backend XECA hiện có (vé xe).** Bị loại vì domain khác (vé, trung chuyển), không có mô hình kho/lô.

## Hệ quả

- Phải bảo trì một fork. Giảm rủi ro bằng: tắt module thay vì xoá, code nghiệp vụ nằm trong module riêng, guard `hasModel` PR ngược upstream.
- Migration của các module đã tắt không chạy được trên DB mới. Cần baseline riêng cho clone (`scripts/xk-setup.sh`: `db --init` theo model rồi đánh dấu migration upstream là đã chạy).
- Lỗ hổng lọc theo kho của Lilog vẫn còn trong clone. Phải sửa trước go-live nếu XECA phục vụ nhiều chủ hàng (việc riêng, có test cách ly).
- Aspose.Cells (in Excel) có thể đang chạy chế độ đánh giá. Cần kiểm tra license trước khi dùng cho phiếu in production.
