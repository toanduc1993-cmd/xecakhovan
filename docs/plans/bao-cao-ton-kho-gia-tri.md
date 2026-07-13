# Spec: Báo cáo tồn kho theo giá trị (2 báo cáo)

## Nguồn
File `docs/bao-cao-ton-kho.xlsx` — 2 sheet:
- **Theo giá PO** — định giá tồn theo giá nhập (purchase order).
- **Theo giá niêm yết** — định giá tồn theo `product.list_price`.

Hai sheet có layout **giống hệt nhau**, chỉ khác cơ sở giá ở cột `Giá sản phẩm` và `Giá trị hàng`.

## Thay đổi so với Excel (theo yêu cầu)
- Excel pivot theo kho (3 nhóm cột: TỔNG CẢ NƯỚC / KHO PHÚ THỌ / KHO BTCOM MIỀN BẮC).
- Báo cáo **bỏ pivot**: gộp SL & giá trị vào **một bộ cột chung**, cho **lọc theo chủ hàng (nhiều) + kho (một hoặc nhiều)**.
- Giữ **độ chi tiết theo lô** (mỗi mã hàng nhiều dòng, mỗi lô 1 dòng — nhóm theo `product + expired_date`, cộng gộp qua location/kho).
- Giữ **đủ 2 cột doanh số**: Số bán tháng trước (ĐVT) và Số tháng tồn kho.

## Cột báo cáo (mỗi dòng = 1 lô)
| Cột | Nguồn |
|---|---|
| STT | index client |
| Mã sản phẩm | `product.code` |
| Tên | `product.name` |
| Đơn vị tính | base unit (product_units factor=1) |
| Quy cách | `product.items_per_box` |
| Giá sản phẩm | PO: `pu_order_line.price * quantity / qty_base` (per base unit, weighted); Niêm yết: `product.list_price` |
| SL theo ĐVT | `SUM(qty_instock)` (base unit) |
| SL theo thùng/kiện | `qty_instock / items_per_box` |
| Date (HSD) | `expired_date` (khóa nhóm lô) |
| Giá trị hàng | `SUM(qty_instock * đơn giá)` |
| Tuổi kho (ngày) | `now - MIN(receive_date)` của lô |
| Số tháng còn date | `(expired_date - now) / 30` |
| Số bán tháng trước (ĐVT) | tổng xuất bán kỳ trước theo product (hiển thị dòng đầu mỗi mã) |
| Số tháng tồn kho | `tổng tồn của mã / số bán tháng` |

## Số bán ("Số bán tháng trước")
Nguồn = **phiếu xuất bán** (`wh_inventory` `type=20` "Xuất bán"), KHÔNG dùng đơn bán.
Lấy **đúng sản phẩm ghi trên phiếu**: `SUM(wh_inventory_line_out.quantity)` (base unit)
`GROUP BY si.product`, `ship_date` trong kỳ, `status IN (2,3)`,
lọc theo `loc_from → wh_location.warehouse` và `owner`. `type=28/29` (lắp ráp combo nội bộ)
KHÔNG tính.

**Combo:** khi tạo yêu cầu xuất kho (`sale.order.create_request`), combo thường đã được
tách thành phần nên phiếu xuất đã ở mức thành phần → không cần nổ. Phiếu nào còn để nguyên
combo (do dữ liệu hoặc luồng riêng không tách) sẽ đếm ở mức combo — **chấp nhận** (quyết định
của chủ dự án), không join `product_combo` để nổ.
**Kỳ cố định = tháng trước (T-1)**, tính ở server (`moment().subtract(1,'month')`),
KHÔNG cho chọn kỳ trên UI. Nhờ đó kỳ luôn đúng 1 tháng → "Số tháng tồn kho"
(= tồn hiện tại / số bán T-1) nhất quán. Lưu ý: phần tồn kho là **tồn hiện tại (live)**,
độc lập với kỳ bán.

## Kiến trúc (theo convention hiện có — không thêm pattern mới)
- **1 method** `instock_value(domains, opts)` trên model `wh.report`
  (`modules/warehouse/models/wh.report.js`) + thêm vào `permissions()` (`REPORT_XNT`).
  `domains.price_type = 'po' | 'list'` chọn cơ sở giá. Trả `{items, meta}`,
  `client_paging` để tính đúng tổng theo mã + đánh dấu dòng đầu.
- **1 view chung** `views/report/instock_value.pug`, nhận `priceType` + `title` qua locals.
- **2 controller** `report.instock_po` / `report.instock_list` (`modules/warehouse/report.js`).
- **2 route + 2 nav** trong `modules/warehouse/index.js` (nhóm "Báo cáo").

## Ràng buộc tuân thủ
- Không migration (chỉ đọc, không đổi schema). Dùng raw query qua `evalPrefix` (parameterized).
- Lọc `owner`/`warehouse` áp mọi query — không rò rỉ chủ hàng khác.
- `pu_order_line.price` đã bị ẩn cho user thiếu `VIEW_PRICE` ở tầng model search; ở đây value
  tính trong SQL nên cần cân nhắc quyền — dùng `REPORT_XNT` cho toàn báo cáo giá trị.
</content>
</invoke>
