# Module "Quản lý đi tuyến" (`route`) — DMS / Đi tuyến

> Backend cho tính năng đi tuyến (DMS). Namespace model: `rt.*` · prefix web: `/admin/route`.
> Kế hoạch chi tiết: [`docs/dms-plan/`](../../docs/dms-plan/).

## Đăng ký module (BẮT BUỘC khi deploy)

Module được nạp qua `app.config.modules` (file `config/<env>.js`, vd `config/dev.js` —
**gitignore**, mỗi môi trường tự giữ). Thêm `'route'` vào mảng `modules`, đặt **trước**
module frontend (`website/frontend`):

```js
modules: [ 'system', /* ... */, 'btnet', 'sale', 'warehouse', 'route', 'website/frontend' ]
```

> Phụ thuộc model ngoài: `route` tham chiếu `wh.customer`, `user`, `res.party`,
> `sale.customer.group`, `product`, `bt.target`, `sale.promo`. Các module tương ứng
> (`warehouse`, `system`, `sale`, `btnet`) phải được nạp trong cùng cấu hình.

Sau khi thêm vào config + chạy migration (E-BE-2), menu **"Quản lý đi tuyến"** xuất hiện ở admin.

## Lưu ý kỹ thuật

- **Ngôn ngữ:** repo thuần JavaScript (CommonJS). Module này dùng `.js` theo khuôn
  `modules/btnet/` (đã được Tech Lead miễn rule AI-R01 cho repo `lilog1-prod`).
- **Goong API:** key/cấu hình Goong (eRouting + bản đồ giám sát) lấy theo **config chung
  từ Admin** (`res.setting`), KHÔNG hardcode — áp dụng ở E-BE-6 / E-BE-8.

## Trạng thái Epic

| Epic | Nội dung | Trạng thái |
|---|---|---|
| E-BE-1 | Scaffold module + auth | ✅ |
| E-BE-2 | Model `rt.*` (12) + migrations + settings | ✅ |
| E-BE-3 | Sync API (`sync_bootstrap`, `sync_delta`) + `rt.mobile`, `rt.tombstone` | ✅ |
| E-BE-4a | `rt.attendance` (check_in/out/leave) + `rt.visit` (open/save_step/close/list) | ✅ |
| E-BE-4b | today_route, day_briefing, customer_360, survey forms/submit | ✅ |
| E-BE-4.7 | Upload ảnh `POST /admin/route/mobile/upload` (multipart, JWT, jimp) | ✅ |
| E-BE-7 | `daily_kpi` + xác nhận idempotency create_order (hạ tầng api) | ✅ |
| E-BE-5 | Web Admin: CRUD tuyến/điểm bán/phân công + copy + Excel + audit | ✅ |
| E-BE-8 | eRouting `rt.route/optimize` (Goong+TSP) + duyệt offroute/customer_draft + KH mới/sửa | ✅ |
| E-BE-6 | Track ingest `rt.track/push` + worker alert (idle/out_of_zone) + dashboard/heatmap (Goong) | ✅ |
| E-BE-9 | Báo cáo tại Lilog: chấm công / viếng thăm / bán hàng / (tồn kho) + export Excel | ✅ |
| E-BE-10 | Import dữ liệu lịch sử DMS | ⛔ DỪNG (chỉ làm sau nghiệm thu P5) |

> **Verify khi deploy (E-BE-9):** báo cáo chấm công/viếng thăm dựa rt.*; tổng hợp bán hàng dựa sale.order. "Nhập xuất tồn" (imExStockCompanyDetail) thuộc warehouse core — GĐ1 trả rỗng, sẽ map khi tích hợp dữ liệu lịch sử (E-BE-10).

> **Verify khi deploy (E-BE-6):** worker Bull `route:track` cần Redis; dashboard/heatmap cần `goong.maptiles_key` (Admin). Detector `no_checkin`/`wrong_route` đã có (unit-test) nhưng cần job theo lịch ngày (cron) để chạy — cấu hình khi deploy. `detectNoCheckin` dùng giờ local server cho `cutoffHour`.

> **Verify khi deploy (E-BE-8):** `rt.route/optimize` gọi Goong Distance Matrix — cần `goong.enabled=true` + `goong.api_key` (Cấu hình Admin chung, tái dùng của transport). Thuật toán TSP (nearest-neighbor + 2-opt) đã unit-test trên ma trận. Tạo `wh.customer` khi duyệt KH mới lưu lat/lng vào `meta` (res_address cần tỉnh/huyện/xã — admin bổ sung sau).

> **Verify khi deploy (E-BE-5):** view Pug + CRUD chạy qua Vue admin (`common-model-read/write`) — cần DB live để render thật. Import/Export Excel dùng `aspose.cells.node` (chỉ Linux) — không chạy thử trên dev macOS; mapping hàng↔record đã unit-test (`lib/excel`).
