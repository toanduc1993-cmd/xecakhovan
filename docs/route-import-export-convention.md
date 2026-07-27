# Khảo sát convention import/export — module route (PHẦN D, 2026-07-14)

## Khung chung (đã đọc code, không đoán)

**Import** (`modules/system/common.js` + màn `system/views/import.pug`):
- `common-import-preview`: đọc header + **10 dòng ĐẦU dạng THÔ** + `model.importable_fields()` (tự sinh từ schema) → người dùng đối chiếu cột. **KHÔNG chạy validate nghiệp vụ, không resolve mã, không báo trùng.**
- `common-import`: đọc cả file, mỗi dòng gọi `model._import(row)` — lỗi gom theo dòng (`failed[{row, message}]`); hỗ trợ gộp nhiều dòng theo `external_id`. Header phải là **tên field kỹ thuật** (hỗ trợ dot-path `a.b[0].c`).
- Quyền chuẩn: `permissions().write` hoặc `.import`. File mẫu tự sinh từ `importable_fields()` (header = tên field).

**Export**: `common-model-export` (generic từ search/method) + `common-export-excel`. Không border, không dòng hướng dẫn tiếng Việt, không layout đặc thù.

**Khoảng trống quyết định:** khung chung **không có dry-run nghiệp vụ** (xem trước cả file với trạng thái từng dòng: sẽ-tạo / trùng-mã-bỏ-qua / lỗi-lý-do). Toàn bộ 3 luồng import của route được xây quanh chính tính năng này và người dùng đang dùng thật.

## Bảng khảo sát 10 controller

| # | Controller | Khung chung đáp ứng được? | Thiếu gì nếu di trú | Nên di trú? |
|---|---|---|---|---|
| 1 | `import_lines` (điểm bán trong tuyến) | Một phần — `_import(row)` resolve được mã KH/tuyến, lỗi theo dòng | Dry-run validate CẢ FILE trước ghi (preview chung chỉ 10 dòng thô); ngữ cảnh "tuyến đang chọn" khi upload; header tiếng Việt + mẫu có hướng dẫn/border | **KHÔNG** — mất dry-run là mất chốt an toàn chính |
| 2 | `import_points` (điểm bán, backup DMS) | Một phần | Như #1, THÊM: geocode Goong throttle **chỉ khi ghi thật** (dry-run không được đốt quota), resolve ward theo tên hành chính, chống trùng SĐT báo trước, nhóm DMS_IMPORT | **KHÔNG** — nghiệp vụ dày nhất, rủi ro cao nhất |
| 3 | `import_routes` (tuyến, mới làm) | Một phần — `_import` tạo được route + `rt_route_assignment` | Dry-run per-row + summary (sẽ tạo/bỏ qua/lỗi/không thấy NV); header tiếng Việt | **KHÔNG** — vừa viết theo đúng khuôn nội bộ của #1/#2, 3 luồng import route đang đồng nhất UX với nhau |
| 4 | `export_lines` | Không | Layout đặc thù: border + khối HƯỚNG DẪN tiếng Việt cuối bảng (chính là file mẫu import #1) | **KHÔNG** — giữ, là "file mẫu" của luồng import |
| 5 | `export_report` (BC viếng thăm) | Gần đủ — đã dùng `Print.print_table_to_res` (tiện ích core), chỉ khác chỗ gom dữ liệu (method detail) | `common-model-export` có nhận `method`, về lý thuyết thay được; đổi = đổi tên file/UX đang dùng, lợi ích ~0 | **KHÔNG (chưa)** — đã đứng trên core Print, phần "riêng" chỉ là gom dữ liệu |
| 6 | `export_visit_detail` | Không | Cột ĐỘNG theo loại ảnh/bước viếng thăm (`visitDetailColumns`) | **KHÔNG** — layout động, khung generic không tả được |
| 7 | `export_route_history` (log thêm/bớt KH) | Gần đủ — cũng qua `Print.print_table_to_res` | Dữ liệu tổng hợp từ sys_log (không phải model.search); cần method + đổi luồng gọi | **KHÔNG (chưa)** — như #5 |
| 8 | `timesheet_export` (chấm công) | Không | Lưới NV × ngày (merge ô, header 2 tầng) tự vẽ aspose | **KHÔNG** — layout đặc thù thật sự |
| 9 | `export_coords_audit` (nhánh DMS_Update) | Không | Báo cáo rà soát đặc thù (thẻ số liệu + 2 sheet) | **KHÔNG** — như #8 |
| 10 | `export_coords_todo` (nhánh DMS_Update) | Không | Như #9 | **KHÔNG** |

## Kết luận + đề xuất

- **Đợt này: 0/10 di trú.** Lý do xuyên suốt: giá trị lớn nhất của khung chung với route là *quyền chuẩn + mẫu tự sinh* — cả hai đã được bù (mọi import đều `req.required(MANAGE)`, đều có nút Tải mẫu riêng); trong khi thứ route hơn hẳn khung chung — **dry-run nghiệp vụ cả file trước khi ghi** — là thứ khung chung chưa có. Di trú bây giờ là đổi UX tốt hơn lấy UX kém hơn, trên các luồng người dùng đang dùng thật.
- **Đường hội tụ đúng (đề xuất, làm sau, cần duyệt):** nâng khung chung thêm hook tùy chọn `_import_preview(rows, opts)` — model nào có thì `common-import-preview` chạy dry-run nghiệp vụ toàn file và trả preview per-row (đúng shape route đang dùng). Khi đó di trú #1 → #3 mới là nâng cấp thật: route bỏ được 3 controller import riêng mà không mất gì. Export báo cáo (#5–#10) giữ nguyên dài hạn — layout đặc thù là yêu cầu nghiệp vụ, không phải nợ kỹ thuật; #5/#7 thực chất đã đứng trên tiện ích core.
