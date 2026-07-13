# Prompt — Agent BACKEND (lilog1-prod): Lịch sử phê duyệt (log duyệt) + lịch sử thay đổi KH

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **THUẦN BE web admin** — không đụng App.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Bổ sung **lịch sử phê duyệt**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/approval-log` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Yêu cầu user
> 1. Ở màn hình phê duyệt, **lưu lại log duyệt**: ai đề xuất · nội dung đề xuất · ai duyệt · kết quả duyệt.
> 2. Nếu **thông tin KH được thay đổi**, lưu lịch sử: ai sửa · nội dung sửa · ai duyệt.

## Quyết định đã chốt (user)
| # | Điểm | Chốt |
|---|---|---|
| 1 | Nơi xem | **Tab "Lịch sử duyệt" ngay trên màn Phê duyệt** (cạnh tab "Chờ duyệt") |
| 2 | Phạm vi | **CẢ 2 loại**: KH mới/sửa (`rt.customer.draft`) **+** Đi ngoại tuyến (`rt.offroute`) |
| 3 | Xuất Excel | **CHƯA CẦN** — chỉ xem + lọc trên màn |

---

## Hiện trạng (đã xác minh — KHÔNG cần rà lại)

**Dữ liệu đã lưu gần đủ, chỉ thiếu chỗ XEM:**

| Bảng | Đã lưu | Thiếu |
|---|---|---|
| `rt.customer.draft` (KH mới/sửa) | `saleman` (ai đề xuất) · `license_data.changes` (nội dung) · `status` 0/1/2 · `approver` (ai duyệt) · `reject_reason` | ❌ **`approved_at`** (thời điểm duyệt) |
| `rt.offroute` (đi ngoại tuyến) | `saleman` · `customer` · `reason` · `status` · `approver` · **`approved_at`** ✅ · `reject_reason` | — (đủ) |

⚠️ **Hai bảng duyệt đang KHÔNG nhất quán**: `rt.offroute` có `approved_at`, `rt.customer.draft` thì không.

**Vấn đề thật:** màn Phê duyệt **chỉ gọi `pending()` = lọc `status = 0`** ⇒ duyệt/từ chối xong, yêu cầu **BIẾN MẤT khỏi màn, không ai tra lại được**.

🔴 **Nghiêm trọng nhất — yêu cầu bị TỪ CHỐI rơi vào hư không:** nó **không** đổi dữ liệu KH nên **không nằm trong lịch sử KH**; nó cũng **rời khỏi hàng đợi** (status ≠ 0). ⇒ **Không tra được ở BẤT KỲ đâu.** ASM không biết mình đã từ chối cái gì, vì sao.

**Yêu cầu 2 (lịch sử KH) — ĐÃ CÓ:** `rt.customer.ext.history()` đọc `sys_log` (`wh.customer` + `rt_customer_ext`) rồi làm giàu bằng `_edit_requests()` → trả **người gửi (saleman) + người duyệt (approver) + cũ→mới**. Hiện ở **tab "Lịch sử"** trong panel điểm bán. → Chỉ cần **RÀ SOÁT + BỔ SUNG**, không làm lại.

---

## Việc

### BE-1 · `rt.customer.draft` — thêm `approved_at`
```js
approved_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm duyệt' },
```
- `approve()` và `reject()` → set `approved_at = new Date()`.
- ⚠️ **KHÔNG dùng `updated_at`** làm mốc duyệt — nó bị **ghi đè bởi MỌI lần write** nên không đáng tin.
- Cho nhất quán với `rt.offroute` (vốn đã có cột này).

### BE-2 · Method `history()` cho **cả 2** model
- `rt.customer.draft.history({ from?, to?, status?, saleman?, approver? })` — quyền `APPROVE` (hoặc `VIEW`).
- `rt.offroute.history({...})` — tương tự.
- Trả các bản ghi **`status <> 0`** (đã duyệt **hoặc** đã từ chối), sắp **mới nhất trước**, phân trang.
- **Mỗi dòng phải có ĐỦ 5 thứ user yêu cầu:**
  1. **Ai đề xuất** → `saleman` + tên
  2. **Nội dung đề xuất** → KH mới: tên/SĐT/địa chỉ · KH sửa: **danh sách trường cũ→mới** (tái dùng `buildEditDiff` đã có) · Đi ngoại tuyến: KH + lý do
  3. **Ai duyệt** → `approver` + tên
  4. **Kết quả** → **Đã duyệt** / **Đã từ chối** + **`reject_reason`** (bắt buộc hiện lý do từ chối)
  5. **Thời điểm**: gửi (`created_at`) **và** duyệt (`approved_at`) — **giờ VN**
- Bộ lọc: **kỳ (từ–đến)** · **kết quả** (duyệt/từ chối/tất cả) · **người đề xuất** · **người duyệt**.
- Truy vấn tham số hoá; **tránh N+1** khi lấy tên user (gom `IN` một lần — mẫu có sẵn ở `pending()`).

### BE-3 · View `approvals.pug` — thêm tab "Lịch sử duyệt"
- Màn Phê duyệt thành **2 tab**: **"Chờ duyệt"** (giữ nguyên toàn bộ hiện có) + **"Lịch sử duyệt"** (mới).
- Tab Lịch sử: **gộp cả 2 loại** trong một bảng, có cột **Loại** (`KH mới` / `Sửa KH` / `Đi ngoại tuyến`) — dùng badge phân biệt.
- Cột: Loại · Người đề xuất · Nội dung · Người duyệt · **Kết quả** (badge xanh Đã duyệt / đỏ Đã từ chối **+ lý do**) · Gửi lúc · Duyệt lúc.
- Nội dung sửa KH: hiển thị **bảng cũ→mới** (như tab Chờ duyệt đang làm).
- Bộ lọc theo kỳ / kết quả / người.
- ⚠️ **Dùng helper `callApi`** (kiểm `res.body.ok`) — **KHÔNG** gọi `$http` trực tiếp, tránh lặp lại bug "báo thành công giả".
- **KHÔNG** làm nút xuất Excel (user chốt chưa cần).

### BE-4 · Rà soát tab "Lịch sử" của KH (yêu cầu 2)
Tab này **đã có** — chỉ **KIỂM và BỔ SUNG nếu thiếu**:
- Có hiện đủ **ai sửa (sale gửi)** · **nội dung cũ→mới** · **ai duyệt** chưa?
- ⚠️ `_edit_requests()` hiện chỉ lấy draft **`status = 1`** (đã duyệt) — **đúng** (bị từ chối thì KH không đổi, không nên nằm trong lịch sử KH). **Giữ nguyên**, đừng "sửa".
- **Bổ sung `approved_at`** vào dòng lịch sử (giờ đã có cột từ BE-1) để biết **duyệt lúc nào**, không chỉ sửa lúc nào.
- Thiếu gì thì bổ sung; **không làm lại từ đầu**.

---

## Test + DoD
- 🔺 **Duyệt** một yêu cầu → nó **rời tab "Chờ duyệt"** và **XUẤT HIỆN ở tab "Lịch sử duyệt"** với kết quả **Đã duyệt** + người duyệt + `approved_at`.
- 🔺 **Từ chối** một yêu cầu → hiện ở tab Lịch sử với **Đã từ chối + LÝ DO** (đây là thứ trước đây **mất hoàn toàn**).
- Lịch sử gộp **cả 2 loại**; cột Loại phân biệt đúng.
- Sửa KH được duyệt → tab Lịch sử **của KH đó** hiện **ai sửa · cũ→mới · ai duyệt · duyệt lúc nào**.
- Bộ lọc kỳ/kết quả/người trả đúng.
- `approved_at` được set khi approve **và** khi reject; **không** dùng `updated_at`.
- Không N+1 (tên user gom một truy vấn).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- `npm run dev` kiểm tay: duyệt 1 cái, từ chối 1 cái → cả hai **tra lại được đầy đủ**.
- Commit tách: `feat(route): approved_at cho rt.customer.draft`, `feat(route): history() cho draft + offroute`, `feat(route): tab Lịch sử duyệt trên màn Phê duyệt`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + nêu rõ tab Lịch sử của KH đã đủ chưa / bổ sung gì.

## Ghi chú (KHÔNG làm trong lần này)
- **Sale trên App hiện không biết yêu cầu của mình bị từ chối vì sao.** Sau khi có `history()` + `reject_reason`, App **có thể** hiện thông báo cho sale — nhưng đó là **việc của App**, làm ở đợt sau. Chỉ **ghi nhận**, đừng tự làm.
