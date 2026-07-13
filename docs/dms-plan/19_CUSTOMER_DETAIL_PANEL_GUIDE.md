# Trang chi tiết điểm bán (Web Admin) — phân tích từ DMS + hướng xử lý

> Khảo sát trực tiếp panel chi tiết khách hàng trên DMS (dms.btcom.vn/customers, 22/06/2026, chỉ đọc) + đối chiếu Lilog. Phạm vi: **BE web admin module "Quản lý đi tuyến"** (trang Quản lý điểm bán). Không đụng App ở phần này.

## 1. Khảo sát panel chi tiết KH của DMS (~20 tab)

Click tên KH → panel mở (nút **Sửa / Xóa / Đóng**), tab trái:

| Tab | Nội dung | Đối chiếu Lilog | Hướng |
|---|---|---|---|
| Thông tin chung | Mã, tên, nhóm/loại KH, trạng thái, kênh, địa chỉ + **bản đồ + tìm đường**, đc giao hàng, khu vực, sinh nhật, người liên hệ, chức vụ, SĐT, email, ảnh | `wh.customer` + `rt_customer_ext` + `res.address` + Goong | **DỰNG** (xem + sửa) |
| Lịch sử | Mỗi thay đổi = 1 dòng **snapshot toàn bộ giá trị** + người + hành động ("Cập nhật từ mobile"/"Khởi tạo từ mobile") | `sys_log` (tự động old/new + username) + draft duyệt | **DỰNG** (audit/version) |
| Liên hệ | Bảng **nhiều người** (họ tên/SĐT/chức vụ/email/sinh nhật/ghi chú/mặc định) | Lilog chỉ 1 người (`contact_name/title`) | **HOÃN** — pilot giữ 1 người |
| Tuyến bán hàng + Lịch sử tuyến | KH thuộc tuyến nào (mã/tên + NV) + thêm tuyến | `rt.route.line`/`bt_saleman_route` + `sys_log` | **DỰNG** (đã có data) |
| Viếng thăm | Lịch sử check-in/out (giờ vào/ra + NV), lọc kỳ | `rt.visit`/`bt_saleman_checkin` | **DỰNG** (đã có data) |
| Bảng giá SP / Lịch sử bảng giá / Hạn mức SP | Bảng giá riêng theo KH (SP/ĐVT/bậc SL/giá/VAT/CK) | Bảng giá `sale_price` (module sale) | **LINK** màn lõi |
| Đặt hàng / Bán hàng / Trả hàng | Đơn của KH | `sale.order` (`bt.saleman/orders`) | **LINK** |
| Công nợ | Sổ công nợ (chứng từ/ngày/số tiền) | Kế toán `lia.customer` | **LINK** |
| Tồn kho SP, Công việc, Loại/Hình thức thanh toán, Email marketing, Trao đổi, Hình ảnh | Phân hệ phụ | Rải rác | **HOÃN**/link |

## 2. Quyết định đã chốt
- **1 người liên hệ** (như pilot) — không làm bảng nhiều liên hệ.
- **Các tab nặng (đơn hàng/công nợ/bảng giá) → LINK sang màn lõi sẵn có**, không dựng lại trong panel.

## 3. Kiến trúc & quy tắc dữ liệu
- **Một bảng KH dùng chung `wh.customer`** + bảng mở rộng **`rt_customer_ext`** (1-1). Quy tắc field:
  - Trường chung của KH (tên, SĐT, email, địa chỉ, nhóm, ghi chú, lat/lng, billing_name, tax_code) → `wh.customer`.
  - Trường chỉ phục vụ đi tuyến (loại KH, trạng thái, đc giao hàng, khu vực, người liên hệ, chức vụ) → `rt_customer_ext`.
- **Sửa trên Web Admin = trực tiếp** (quyền MANAGE), `sys_log` tự ghi old→new. *(Khác với App: sale sửa thì CHỜ DUYỆT — khi duyệt cũng ghi vào cùng `wh.customer` + `sys_log` → lịch sử thống nhất.)*

## 4. Phạm vi panel sẽ dựng (4 tab + link)
**DỰNG:** Thông tin chung (xem + Sửa) · Lịch sử (audit) · Tuyến · Viếng thăm.
**LINK (nút mở màn lõi, lọc theo KH):** Đơn hàng · Công nợ · Bảng giá.
**HOÃN GĐ2:** nhiều người liên hệ, tồn kho, email marketing, công việc, trao đổi.

## 5. Hướng dựng (BE, module route)

### 5.1 View — nâng modal sửa hiện tại thành panel chi tiết
- `views/points.pug`: thay modal sửa (chỉ ext) bằng **panel chi tiết** dạng tab trái (Thông tin chung / Lịch sử / Tuyến / Viếng thăm) + thanh nút **Sửa · Đóng** + nhóm nút **Link**: Đơn hàng, Công nợ, Bảng giá.
- Mở panel khi click tên KH (giống DMS).

### 5.2 Endpoint dữ liệu — `rt.customer.ext`
- `detail(customer)` → gộp: `wh.customer` (trường chung) + `rt_customer_ext` (trường đi tuyến) + `res.address` (+lat/lng cho bản đồ Goong) + nhóm KH + tuyến đang gán + N viếng thăm gần nhất.
- **Sửa:** mở rộng `save()` (hoặc thêm `save_full`) để ghi **đúng nơi theo field** — trường chung → `wh.customer.write`, trường đi tuyến → `rt_customer_ext`. Validate trùng SĐT (trừ chính nó). `sys_log` tự audit.
- `history(customer)` (tab Lịch sử) → đọc `sys_log` (objectid = customer) trả `{thời gian (giờ VN), người thực hiện, hành động, trường: cũ → mới}`; **làm giàu**: nếu thay đổi đến từ yêu cầu sửa của sale (approved draft `edit_for=customer`) thì hiển thị thêm **người gửi (sale)** bên cạnh **người duyệt**.
- Tab **Tuyến**: `rt.route.line`/`bt_saleman_route` theo customer (mã/tên tuyến + NV).
- Tab **Viếng thăm**: `bt_saleman_checkin`/`rt.visit` theo customer (giờ vào/ra + NV), lọc kỳ.

### 5.3 Link sang màn lõi (không dựng lại)
- **Đơn hàng:** nút mở danh sách đơn lọc theo KH (màn sale/bt.saleman orders).
- **Công nợ:** nút mở màn công nợ kế toán theo KH (`lia.customer`).
- **Bảng giá:** nút mở bảng giá theo KH (module sale) nếu có.

## 6. Quan hệ với tính năng App (sale thêm/sửa KH)
- App: sale **thêm** (trực tiếp) + **sửa chờ duyệt** (phạm vi KH trong tuyến mình) — đã chốt ở phần trước. Khi ASM duyệt ở hàng đợi Phê duyệt → áp vào `wh.customer` → hiện luôn ở panel này + tab Lịch sử.
- → Panel chi tiết Web Admin và luồng App **chung một nguồn dữ liệu + chung lịch sử**.

## 7. DoD & ước lượng
- Test: `detail()`/`history()` trả đúng shape; `save_full` ghi đúng nơi theo field + chặn trùng SĐT; sys_log ghi nhận.
- `node --test modules/route/test/*.js` xanh + `npm run lint` sạch; `npm run dev` kiểm panel mở/sửa/lịch sử/link.
- **Ước lượng:** ~1.5–2 ngày BE (panel + 4 tab + link). Không có phần App ở feature này.

> Ghi chú: khảo sát DMS thực hiện read-only qua Claude in Chrome trong một tab riêng; không thao tác ghi/sửa trên hệ DMS.
