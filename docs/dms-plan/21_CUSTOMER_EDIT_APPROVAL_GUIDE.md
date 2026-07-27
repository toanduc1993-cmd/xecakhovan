# Hướng dẫn: Sale SỬA khách hàng (chờ duyệt) — App + BE

> Hoàn tất phần còn thiếu của tính năng thêm/sửa KH. **Thêm KH đã có** (F4, trực tiếp). Phần này làm **SỬA chờ duyệt**. Nhánh DMS.

## Quyết định đã chốt
- Sửa = **chờ duyệt** (không áp ngay). Phạm vi = **KH thuộc tuyến của sale**. **Không xóa** KH.
- Sale sửa được **cả trường chung** (tên, SĐT, địa chỉ, nhóm, ghi chú…) **lẫn trường mở rộng đi tuyến** (loại KH, trạng thái, đc giao hàng, khu vực, người liên hệ, chức vụ).
- **Lịch sử (ai sửa/ai duyệt, cũ→mới) đã có sẵn** ở panel Web Admin (tab Lịch sử) — KHÔNG làm thêm.

## Hạ tầng đã có (tái dùng)
- App: `customer_draft_service.requestEdit({customer, changes})` → outbox `customer.request_edit` → `rt.mobile/customer_request_edit` (đã nối, chỉ thiếu UI gọi).
- BE: `rt.customer.draft` (status chờ duyệt, `approver`, `reject_reason`) + hàng đợi **Phê duyệt** web admin (`/admin/route/approvals`) đã có nút Duyệt/Từ chối.
- BE: `splitCustomerFields()` (lib/points) tách trường chung/đi tuyến — **tái dùng khi duyệt**.

---

# PHẦN BE

## BE-1 · Kiểm phạm vi "KH trong tuyến mình" — `rt.mobile/customer_request_edit`
- Trước khi tạo draft, kiểm `arg.customer` có thuộc tuyến của sale không:
```js
const Route = this.db.getModel('bt.saleman.route');
const inRoute = await Route.first([['saleman_id', '=', this.user.id], ['customer_id', '=', arg.customer]]);
if (!inRoute) throw new Error('Khách hàng không thuộc tuyến của bạn');
```
- Giữ idempotent theo `client_uuid` (đã có). Lưu `license_data = { edit_for: customer, changes }`.

## BE-2 · Duyệt áp ĐÚNG NƠI — `rt.customer.draft.approve()`
- Hiện chỉ `Customer.write(changes)` vào `wh.customer` → **chưa xử lý trường ext**. Sửa nhánh edit:
```js
if (editFor) {
    const changes = (draft.license_data && draft.license_data.changes) || {};
    // Tái dùng save_full: tự tách trường chung→wh.customer, trường đi tuyến→rt_customer_ext, chặn trùng SĐT.
    const Ext = this.db.getModel('rt.customer.ext', { user: this.user });
    await Ext.save_full(Object.assign({ customer: editFor }, changes));
    const rec = await this.write({ id: draft.id, status: 1, approver: this.user.id, created_customer: editFor });
    return { id: rec.id, status: 1, customer: editFor };
}
```
- `sys_log` tự ghi old→new khi `wh.customer.write` + `rt_customer_ext.write` → hiện ở tab Lịch sử (kèm người gửi từ draft).
- *(Tuỳ chọn)* thêm field `approved_at` cho rõ thời điểm duyệt (hiện suy từ `updated_at`).

## BE-3 · Test
- `customer_request_edit`: KH ngoài tuyến → từ chối; trong tuyến → tạo draft.
- `approve()` (edit): trường chung vào `wh.customer`, trường ext vào `rt_customer_ext`; chặn trùng SĐT.

---

# PHẦN APP

## APP-1 · Nút "Sửa" + màn sửa
- `lib/screens/customer/customer_detail_screen.dart`: thêm nút **"Sửa thông tin"** (IconButton/menu) → mở `CustomerEditScreen(customer)`.
- `lib/screens/customer/customer_edit_screen.dart` (mới): form tái dùng layout form tạo KH, gồm:
  - Trường chung: Tên, SĐT, Địa chỉ, Nhóm (N3 GT/N4…), Ghi chú.
  - Trường đi tuyến: Loại KH, Trạng thái, Địa chỉ giao hàng, Khu vực, Người liên hệ, Chức vụ.
  - **Đổ sẵn giá trị hiện tại** (general từ dữ liệu KH local; nếu ext chưa có ở local → để trống cho sale nhập, hoặc fetch qua hồ sơ 360°).
- **Chỉ gửi trường THAY ĐỔI:** so giá trị cũ → build `changes` map gồm các field khác giá trị → gọi `service.requestEdit(customer: id, changes: changes)`.
- Sau khi gửi: SnackBar "**Đã gửi yêu cầu sửa (chờ duyệt)**"; (tuỳ chọn) hiển thị nhãn "đang chờ duyệt" ở màn chi tiết.
- Offline OK (requestEdit đã đẩy qua outbox).

## APP-2 · Test
- Widget/service test: chỉ gửi field thay đổi (không gửi field giữ nguyên); `requestEdit` enqueue đúng payload `{customer, changes}`.

---

## Thứ tự & DoD
- BE trước (BE-1, BE-2) → App sau (APP-1). Audit/lịch sử: KHÔNG cần làm (đã có ở panel web admin).
- **DoD BE:** `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- **DoD App:** `flutter analyze` 0 error/warning + `flutter test` pass.
- **Kiểm liên thông:** App gửi sửa → hàng đợi Phê duyệt (web) hiện yêu cầu → Duyệt → giá trị áp vào KH (general + ext) → tab Lịch sử hiển thị cũ→mới + người gửi/người duyệt.
- **Ước lượng:** BE ~0.5 ngày · App ~0.5–1 ngày.
