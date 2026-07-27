# Prompt — Agent BACKEND: Panel chi tiết điểm bán (web admin)

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**. Toàn bộ là BE web admin — KHÔNG đụng App.

---

Bạn là agent Backend dự án Đi tuyến (Lilog, nhánh DMS). Dựng **panel chi tiết điểm bán** cho trang "Quản lý điểm bán" theo `docs/dms-plan/19_CUSTOMER_DETAIL_PANEL_GUIDE.md` (phân tích từ DMS). Bám pattern code hiện có (points.pug / rt.customer.ext / approvals). Xác nhận `git branch --show-current` = DMS.

## Quyết định đã chốt
- **1 người liên hệ** (giữ như pilot — KHÔNG làm bảng nhiều liên hệ).
- Tab nặng (đơn hàng/công nợ/bảng giá) → **LINK sang màn lõi**, KHÔNG dựng lại.
- Sửa trên web admin = **trực tiếp** (quyền MANAGE), `sys_log` tự audit. (Khác App: sale sửa chờ duyệt — cùng đổ vào `wh.customer` nên lịch sử thống nhất.)
- Quy tắc field: trường chung KH → `wh.customer`; trường đi tuyến → `rt_customer_ext`.

## Phạm vi — panel gồm 4 tab DỰNG + nhóm nút LINK
**Tab DỰNG:** Thông tin chung (xem + Sửa) · Lịch sử · Tuyến · Viếng thăm.
**Nút LINK (mở màn lõi, lọc theo KH):** Đơn hàng · Công nợ · Bảng giá.

## Việc
1. **View** `views/points.pug`: click tên KH → mở **panel chi tiết** dạng tab trái (Thông tin chung / Lịch sử / Tuyến / Viếng thăm) + nút **Sửa · Đóng** + nhóm nút LINK (Đơn hàng/Công nợ/Bảng giá). Thay cho modal sửa hiện tại (đang chỉ sửa ext).
2. **`models/rt.customer.ext.js`** thêm method:
   - `detail({ customer })` → gộp `wh.customer` (trường chung) + `rt_customer_ext` (trường đi tuyến) + `res.address` (+lat/lng cho bản đồ Goong) + nhóm KH + tuyến đang gán + N viếng thăm gần nhất.
   - `save_full(arg)` (hoặc mở rộng `save`) → ghi **đúng nơi theo field**: trường chung (name, contact_number, email, address_raw, notes, nhom_member, member_sub_type, billing_name, tax_code) → `wh.customer.write`; trường đi tuyến (customer_type, status, delivery_address, area, contact_name, contact_title) → `rt_customer_ext`. Chặn trùng SĐT (trừ chính nó). `sys_log` tự audit.
   - `history({ customer })` → đọc `sys_log` (objectid = customer) trả `{ thời_gian (giờ VN, utcOffset(7)), người_thực_hiện, hành_động, thay_đổi: [{trường, cũ, mới}] }`; **làm giàu**: nếu thay đổi đến từ yêu cầu sửa của sale (approved `rt.customer.draft` có `license_data.edit_for=customer`) thì kèm **người gửi (saleman)** cạnh **người duyệt**.
3. **Tab Tuyến**: dữ liệu từ `rt.route.line`/`bt_saleman_route` theo customer (mã/tên tuyến + NV).
4. **Tab Viếng thăm**: từ `bt_saleman_checkin`/`rt.visit` theo customer (giờ vào/ra + NV), lọc kỳ.
5. **Nút LINK**: Đơn hàng → màn đơn lọc theo KH; Công nợ → màn kế toán `lia.customer` theo KH; Bảng giá → màn bảng giá module sale theo KH (nếu hỗ trợ tham số). Chỉ cần điều hướng đúng URL + tham số customer.

## Test + DoD
- Test: `detail()`/`history()` trả đúng shape; `save_full` ghi đúng nơi theo field + chặn trùng SĐT; lịch sử đọc đúng từ sys_log + kèm người gửi khi từ draft.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh; `npm run lint` sạch; `npm run dev` kiểm: mở panel, sửa lưu đúng (trường chung vào wh.customer, trường đi tuyến vào ext), tab Lịch sử hiển thị cũ→mới + ai sửa/ai duyệt, tab Tuyến/Viếng thăm có dữ liệu, nút LINK mở đúng màn.
- Commit tách theo phần (vd `feat(route): panel chi tiết điểm bán — detail/save_full (xem+sửa)`, `feat(route): tab Lịch sử (sys_log + draft)`, `feat(route): tab Tuyến + Viếng thăm + link màn lõi`). Đẩy nhánh DMS.
- Kết thúc: tóm tắt thay đổi + kết quả test/lint.
