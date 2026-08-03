# Báo cáo lỗi: App Sale lấy SAI bảng giá khi CVKD có nhiều chủ hàng

**Ngày:** 14/07/2026 · **Môi trường phát hiện:** PROD · **Mức độ:** Nghiêm trọng (sai giá bán cho khách)
**Trạng thái:** Đã chẩn đoán xong, **CHƯA sửa** — chờ Tech Lead quyết định phương án.

---

## 1. Tóm tắt điều hành

App Sale đang chọn bảng giá theo **chủ hàng ĐẦU TIÊN** trong danh sách của tài khoản (`storers[0]`), **KHÔNG phải** chủ hàng mà CVKD đang chọn trên App.

- **Code KHÔNG hề thay đổi** — logic này có từ commit cũ `a2ed4121`.
- Trước nay không ai thấy lỗi vì **mỗi CVKD chỉ được gán 1 chủ hàng** → `storers[0]` **luôn trùng** chủ hàng đang chọn → **ra kết quả đúng một cách tình cờ**.
- Khi tài khoản test được gán **2 chủ hàng**, lỗi **lộ ra ngay**.

**Rủi ro nếu không xử lý:** ngày nào có một CVKD thật được gán chủ hàng thứ hai (hệ thống **được thiết kế cho điều đó** — App có sẵn giao diện chọn chủ hàng), CVKD sẽ **báo giá của chủ hàng A cho khách của chủ hàng B**. **Không có cảnh báo, không có lỗi** — chỉ có đơn hàng sai giá.

---

## 2. Hiện tượng quan sát được

| | Tài khoản **SALEMAN** | Tài khoản **ADMIN** |
|---|---|---|
| Danh sách chủ hàng | `[81 Đà Nẵng, 73 Phú Thọ]` | 42 chủ hàng, `storers[0] = 95 BTCom Home` |
| Chủ hàng **đang chọn** trên App | **73 Phú Thọ** | **73 Phú Thọ** |
| Bảng giá thực nhận | **84** (Đà Nẵng) ❌ | **65** (Phú Thọ) ✅ |
| Sản phẩm hiển thị | Bia Huda **0đ**, Coca **0đ** | COMBO, **giá thật** (2.785.000đ…) |

**Cùng chọn một chủ hàng, ra hai danh sách sản phẩm và hai bảng giá khác nhau.**

> Ghi chú: tài khoản ADMIN ra **đúng** hoàn toàn do **may mắn** — `storers[0]` của admin (BTCom Home) không có setting bảng giá riêng nên rơi về **bảng giá chung = 65**, mà 65 **tình cờ chính là** bảng giá Phú Thọ.

---

## 3. Nguyên nhân gốc

### 3.1 Luồng hiện tại

**BE — `bt.saleman/profile`:**
```js
const storers = await StorerUser.mine();
let sale_price = await Settings.readInt('bt.saleman.sale_price', 0);              // ① bảng giá CHUNG
if (storers.length > 0) {
    sale_price = await Settings.readInt('bt.saleman.sale_price.' + storers[0].id, sale_price);   // ② override theo storers[0]
}
```

**App — gửi lên khi tìm sản phẩm:**
```dart
searchProductsBySalePrice(
  ownerId : storerId,                    // ✅ chủ hàng ĐANG CHỌN
  salePrice: profile?.salePrice ?? 1,    // ❌ bảng giá chốt từ lúc ĐĂNG NHẬP (theo storers[0])
);
```

**BE — `bt.product/search_by_sale_price`:** định giá theo **`sale_price`** App gửi lên. Tham số `owner` gần như **không ảnh hưởng** kết quả.

### 3.2 Ba khiếm khuyết chồng nhau

| # | Khiếm khuyết | Hậu quả |
|---|---|---|
| **A** | Bảng giá suy từ **`storers[0]`** — một thứ tự **tình cờ**, không phải lựa chọn của người dùng | Sai bảng giá khi có ≥2 chủ hàng |
| **B** | `profile.salePrice` **chốt một lần lúc đăng nhập**, App **không nạp lại** khi đổi chủ hàng | Đổi chủ hàng trên App **không bao giờ đổi được bảng giá** |
| **C** | App có `?? 1` — không có bảng giá thì **đoán đại bảng giá số 1** | Ra sản phẩm/giá vô nghĩa, **không báo lỗi** |

### 3.3 Bằng chứng (log chạy thật trên iPhone, PROD)

```
[DMS] PROFILE name="SALEMAN" sale_price=84 storers=2
[DMS]   storers[0] id=81 "BTNET Đà Nẵng"
[DMS]   storers[1] id=73 "BTNET Phú Thọ"
[DMS] Chủ hàng đang chọn=73 ; storers[0]=81  → ⚠️ LỆCH
[DMS] GIÁ search_by_sale_price owner=81 sale_price=84 → BTBIHD0002 giá=0.0 · BTNNCC0003 giá=0.0
→ Đổi chủ hàng 81 → 73: DANH SÁCH VÀ GIÁ KHÔNG ĐỔI (sale_price vẫn 84)
```

Đối chứng trên tài khoản ADMIN (`sale_price=65`), cùng phiên:
```
[DMS][GIÁ][LỖI] search_by_sale_price(owner=81, sale_price=65)
    → Exception: "Bảng giá của chủ hàng này là 84, không thể dùng bảng giá khác"
[DMS]           search_by_sale_price(owner=73, sale_price=65) → KHÔNG lỗi, trả 20 SP (COMBO, giá thật)
```
⇒ BE **có** cơ chế kiểm bảng giá theo chủ hàng, nhưng **chỉ dùng để chặn**, không dùng để **quyết định**.

---

## 4. 🔑 Phát hiện quan trọng nhất: **HỆ THỐNG ĐÃ CÓ SẴN CƠ CHẾ ĐÚNG**

Hệ thống đang duy trì **HAI nguồn sự thật** cho cùng một câu hỏi *"chủ hàng nào dùng bảng giá nào?"*:

### ✅ Cơ chế ĐÚNG — đã có, nhưng luồng App **KHÔNG dùng**
Bảng **`sale_price_storer`** — chính là mục **"Chủ hàng"** trên form Chỉnh sửa bảng giá. Bảng giá **#65 "Bảng giá tích hợp BTNET Phú Thọ"** **ĐÃ được gán** cho `[TEST, BTNET Phú Thọ, BTNET PRELIVE]`.

Và `sale.price` **đã có sẵn hàm tra cứu**:
```js
async for_owner(owner) {
    SELECT p.* FROM sale_price p
    LEFT JOIN sale_price_storer s ON p.id = s.sale_price
    WHERE p.active = true
      AND p.effective_date <= now AND p.expires_date >= now      // kiểm hiệu lực
      AND (s.storer = $1 OR s.storer IS NULL)                     // gán riêng, hoặc dùng chung
}
```
**Hàm này hiện chỉ được module `loyalty` dùng. Module đi tuyến / App CHƯA từng dùng.**

### ❌ Cơ chế SAI — luồng App đang dùng
`res.setting` khoá `bt.saleman.sale_price.{storerId}` — một setting **rời**, phải **gán bằng tay**, **trùng lặp** thông tin đã có trên bảng giá.

**Dữ liệu đã đúng sẵn ở nơi đúng. Luồng App chỉ đang hỏi nhầm nguồn.**

⚠️ Đây là **cùng một lớp vấn đề** với sự cố *"hai bảng tuyến"* trước đây: **hai nguồn sự thật cho cùng một dữ kiện**, và code đọc nhầm nguồn.

---

## 5. Nhận định

1. **Đây là bug tiềm ẩn lâu năm, không phải regression mới.** Code không đổi; **dữ liệu** đổi (gán chủ hàng thứ 2) đã kích hoạt nó.
2. **Nó đúng nhờ may mắn, không nhờ thiết kế.** Hai lớp may mắn (mỗi sale 1 chủ hàng + bảng giá chung tình cờ là của pilot) đã che kín logic sai suốt thời gian qua.
3. **Nó thất bại một cách IM LẶNG.** Không lỗi, không cảnh báo — chỉ **hiện một mức giá trông hoàn toàn hợp lệ** nhưng là của chủ hàng khác. Đây là kiểu lỗi nguy hiểm nhất: **sai mà trông đúng**.
4. **Cơ chế setting là nợ kỹ thuật.** Nó trùng lặp `sale_price_storer`, phải bảo trì tay, và **sẽ tiếp tục sai** mỗi khi mở chủ hàng mới mà ai đó quên gán setting.

---

## 6. Phương án xử lý

### Phương án A — **Dùng `sale.price.for_owner(owner)`** *(khuyến nghị)*
- BE tra bảng giá **từ `owner` App gửi lên**, bằng hàm **đã có sẵn** `for_owner()` (đọc `sale_price_storer`, kiểm hiệu lực + trạng thái).
- **Bỏ hẳn** cơ chế setting `bt.saleman.sale_price.{storerId}` và `bt.saleman.sale_price`.
- App **không gửi `sale_price` nữa** — BE tự quyết. Bỏ `?? 1`.

| Ưu | Nhược |
|---|---|
| Xoá bỏ nguồn sự thật thứ hai — hết cả **lớp** lỗi này | Đụng luồng đặt đơn (cần regression test kỹ) |
| **Không cần cấu hình gì thêm** — dữ liệu đã đúng sẵn | Cần chốt quy tắc khi 1 chủ hàng khớp **nhiều** bảng giá (xem §7) |
| Mở chủ hàng mới → gán trên form bảng giá → **App tự đúng** | |

### Phương án B — Giữ setting, nhưng lấy theo **owner đang chọn**
- Đổi `storers[0].id` → `opts.owner`; App nạp lại `profile` khi đổi chủ hàng (hoặc BE tự tra theo owner mỗi lần gọi).

| Ưu | Nhược |
|---|---|
| Thay đổi nhỏ, ít rủi ro hơn | **Vẫn giữ 2 nguồn sự thật** → vẫn phải nhớ gán setting cho mỗi chủ hàng mới |
| | Chủ hàng mới quên gán setting → **lại rơi về bảng giá chung, im lặng** |

### Phương án C — Chỉ gán 1 chủ hàng cho mỗi CVKD *(KHÔNG khuyến nghị)*
- Né mìn chứ không gỡ mìn. **Triệt tiêu tính năng nhiều chủ hàng** mà hệ thống đã xây (App có sẵn giao diện chọn chủ hàng).
- Bug vẫn nằm đó, chờ người sau vấp phải.

### Việc chung cho **mọi** phương án — **BẮT BUỘC**
> **Không resolve được bảng giá cho chủ hàng → BÁO LỖI RÕ RÀNG, chặn lên đơn.**
> **TUYỆT ĐỐI KHÔNG** lặng lẽ dùng bảng giá của chủ hàng khác / bảng giá chung / "đoán đại bảng giá số 1".
>
> Đây là thứ biến một **lỗi cấu hình 5 phút** thành một **cuộc điều tra cả ngày** — và tệ hơn, có thể thành **đơn hàng sai giá cho khách thật**.

---

## 7. ❓ Điểm cần Tech Lead quyết

1. **Chọn phương án A hay B?** (Khuyến nghị **A**.)
2. **Khi một chủ hàng khớp NHIỀU bảng giá hợp lệ** (vd vừa có bảng gán riêng, vừa có bảng dùng chung `storer IS NULL`) — `for_owner()` trả về **mảng**. Ưu tiên thế nào?
   - (a) Ưu tiên bảng **gán riêng** cho chủ hàng đó, chỉ dùng bảng chung khi không có; hoặc
   - (b) Lấy bảng có **hiệu lực mới nhất**; hoặc
   - (c) **Báo lỗi**, bắt admin chỉ định rõ.
3. **Có bỏ hẳn setting `bt.saleman.sale_price*` không?** (Nếu chọn A — nên bỏ, nhưng cần rà xem còn chỗ nào đang đọc.)

---

## 8. Phụ lục — các vấn đề khác phát hiện cùng đợt (không nằm trong phạm vi báo cáo này)

| # | Vấn đề | Mức độ |
|---|---|---|
| 1 | `products_stock` gửi body **rỗng `[{}]`** → BE trả **76.082 sản phẩm** (toàn bộ catalog) về điện thoại; tồn **không lọc theo chủ hàng** | Cao (hiệu năng + sai phạm vi) |
| 2 | Tồn ở **màn lên đơn** và **màn Tồn kho** đến từ **2 truy vấn khác phạm vi** → có thể hiện 2 số khác nhau cho cùng 1 SP | Trung bình |
| 3 | **16 chỗ nuốt lỗi** trong App (đã gắn log, chưa đổi hành vi) — gồm `_fetchDefaultProducts` (BE chặn → App hiện **danh sách trống im lặng**) | Cao |
| 4 | Catalog offline (`sync_bootstrap`) cũng dùng `storers[0]` → **offline sẽ dùng sai bảng giá** | Cao |

---

## 9. Bài học chung (đề xuất thành quy ước kỹ thuật)

Trong đợt test này, **hầu hết thời gian điều tra bị đốt vào cùng một căn bệnh**: *hệ thống thất bại nhưng vẫn báo cáo tự tin*.

- Duyệt thất bại → giao diện báo **"Đã duyệt"**
- Ghi hồ sơ KH thất bại → App báo **"tạo thành công"** (mất trắng Chủ cửa hàng/Zalo/FB)
- `SUM` gặp NaN → hiện **"0 đ"**
- Lỗi server → App nói **"ngoại tuyến"**
- `Access denied` → hiện **giá 0đ** (một mức giá hợp lệ!)
- Không có bảng giá → **đoán đại bảng giá số 1**

**Đề xuất 2 quy ước bắt buộc:**
1. **Thao tác thất bại PHẢI báo thất bại, kèm lý do thật.** Cấm `catch` nuốt lỗi rồi trả giá trị mặc định trông-có-vẻ-hợp-lệ.
2. **Không đoán thay người dùng.** Thiếu dữ liệu cấu hình → **báo lỗi và chặn**, không tự chọn một giá trị thay thế.

*(Lưu ý riêng: BE trả **HTTP 200 kể cả khi lỗi** (`{ok:false}`). Mọi client **phải kiểm cờ `ok`**, không được chỉ nhìn mã HTTP — đây là nguồn của lỗi "báo thành công giả" ở màn Phê duyệt.)*
