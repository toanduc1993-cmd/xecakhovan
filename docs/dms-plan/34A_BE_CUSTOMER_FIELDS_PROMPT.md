# Prompt — Agent BACKEND (lilog1-prod): Bổ sung trường KH + phân giải phân khúc N1–N4 → nhóm thực

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**. **BẮT BUỘC làm TRƯỚC** prompt App `34B`.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Việc: bổ sung trường thông tin KH để **App tạo KH gửi lên đủ**, **màn Quản lý điểm bán hiển thị + sửa được**, và **phân giải phân khúc N1–N4 thành nhóm KH thực**.

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/customer-fields` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Yêu cầu user
> Thêm trường khi tạo KH mới: **Nhóm KH (chọn N1–N4)** · MST · **Tách tên cửa hàng/chủ cửa hàng** · Email (không bắt buộc) · SĐT/TK Zalo · Link FB.
> **KH tạo ở App phải đưa về màn Quản lý điểm bán.**
> Sale **chỉ chọn N1–N4** (cả khi tạo lẫn khi sửa). **BE phải tự hiểu N2 = gán vào nhóm thực `BTNETSIBUON`.**

## Bảng ánh xạ trường — ĐÃ CHỐT
| Trường | Nơi lưu | Trạng thái |
|---|---|---|
| Tên cửa hàng | `wh.customer.name` | ✅ đã có |
| **Chủ cửa hàng** | **`rt_customer_ext.contact_name`** (tái dùng "Người liên hệ" — **KHÔNG tạo cột mới**) | ✅ đã có |
| **Nhóm KH (N1–N4)** | App gửi **`segment`**; BE **phân giải → nhóm thực** → quan hệ `groups` của `wh.customer` | 🆕 **logic mới** |
| MST | `wh.customer.tax_code` | ✅ đã có |
| Email | `wh.customer.email` | ✅ đã có |
| **SĐT Zalo** | **`rt_customer_ext.zalo_phone`** | 🆕 cột mới |
| **Tên TK Zalo** | **`rt_customer_ext.zalo_account`** | 🆕 cột mới |
| **Link FB** | **`rt_customer_ext.facebook_url`** | 🆕 cột mới |

**Nguyên tắc:** chỉ thêm cột vào `rt_customer_ext`. **KHÔNG thêm cột vào `wh.customer`** (bảng dùng chung toàn ERP).

---

## PHẦN 1 — ⭐ Phân giải phân khúc N1–N4 → nhóm KH thực (QUAN TRỌNG NHẤT)

### Hiện trạng (đã xác minh — KHÔNG cần rà lại)
- `modules/btnet/lib/segments.js`: N1–N4 + "Khác" là **RỔ**, gom **nhiều nhóm thực** (`sale_customer_group`). Config lưu ở `res.setting` khoá **`bt.saleman.segments`** dạng `{ "N1": ["BTNETKA"], "N2": ["BTNETSIBUON"], ... }` (ref = **mã** hoặc **id** nhóm).
- Màn cấu hình: `views/customer-segments.pug` (menu Cài đặt → *Phân khúc khách hàng*) — mỗi nhóm thực có radio N1/N2/N3/N4/Khác.
- `bt.saleman.customer_groups()` hiện trả `bucketCatalog()` = N1–N4 + Khác → **dùng làm chip LỌC** trên App.
- **Cấu hình thực tế hiện tại đang là 1-1**: N1=`BTNETKA` · N2=`BTNETSIBUON` · N3=`BTNETSHOP` · N4=`BTNETMC`. Các nhóm còn lại → Khác.

### ⚠️ Vấn đề phải giải
Sale chọn **"N2"** → BE phải gán KH vào **nhóm thực** (`sale_customer_group_member`). Nhưng rổ **có thể chứa nhiều nhóm** (đó là mục đích của rổ, phục vụ LỌC) → BE cần biết **gán vào nhóm nào**.

### Giải pháp — "nhóm mặc định khi tạo KH" cho mỗi rổ
Viết helper trong `lib/segments.js`: **`defaultGroupRefForBucket(cfg, bucket)`**:
1. Rổ có **đúng 1 nhóm** → **nhóm đó tự động là mặc định** (không cần admin thao tác gì — khớp cấu hình hiện tại, chạy được ngay).
2. Rổ có **nhiều nhóm** → dùng nhóm được **đánh dấu mặc định** trong config.
3. Rổ có **0 nhóm**, hoặc nhiều nhóm mà **chưa đánh dấu mặc định** → **NÉM LỖI RÕ RÀNG**: `Phân khúc {N2} chưa gán nhóm khách hàng mặc định — liên hệ quản trị viên`. **TUYỆT ĐỐI KHÔNG gán bừa nhóm đầu tiên** (gán sai âm thầm còn tệ hơn báo lỗi).

- Mở rộng config `bt.saleman.segments` để lưu được nhóm mặc định (vd `{ "N2": { "groups": ["BTNETSIBUON","GT2023"], "default": "BTNETSIBUON" } }`) — **phải tương thích ngược** với dạng mảng hiện tại (`{"N2": ["BTNETSIBUON"]}` vẫn đọc được).
- **Màn `customer-segments.pug`**: thêm **cột đánh dấu "Nhóm mặc định khi tạo KH"** (radio/sao) — chỉ cần thiết khi một rổ có >1 nhóm. Hiện cảnh báo trực quan nếu rổ có nhiều nhóm mà chưa chọn mặc định.
- Helper `resolveSegmentGroup(db, bucket)` → trả **id nhóm thực** (tra `sale.customer.group` theo mã hoặc id từ ref).

### Nơi áp dụng — cả 3 đường tạo/sửa KH đều phải dùng CHUNG helper này
1. **App tạo KH**: `bt.saleman.create_customer` nhận `segment` ∈ `N1|N2|N3|N4` → resolve → gán `groups`.
2. **App sửa KH (chờ duyệt)**: `rt.mobile.customer_request_edit` → `rt.customer.draft.approve()` → khi `changes.segment` có giá trị thì resolve → cập nhật nhóm.
3. **Web admin**: `rt.customer.ext.create_full` / `save_full` (form Thêm/Sửa điểm bán) → cũng cho chọn N1–N4 và resolve giống hệt.

### 🚨 QUY TẮC BẮT BUỘC khi ĐỔI phân khúc của KH đã có — CHỈ HOÁN ĐỔI, KHÔNG GHI ĐÈ
Một KH **thuộc NHIỀU nhóm cùng lúc**: nhóm phân khúc (vd `BTNETSHOP` = N3) + nhóm vùng (`BTNET_PTH`) + nhóm chiến dịch (`BTNET_HCPT`)…

**TUYỆT ĐỐI KHÔNG** ghi kiểu `groups = [nhóm_mới]` → sẽ **xoá sạch nhóm vùng/chiến dịch** của KH, mất dữ liệu âm thầm.

Viết helper **`applySegmentGroup(db, customerId, bucket)`**:
1. Lấy danh sách nhóm hiện tại của KH.
2. **Gỡ CHỈ những nhóm thuộc rổ N1–N4** (tra từ config `bt.saleman.segments` — dùng `allBucketRefs()`).
3. **Thêm** nhóm mặc định của rổ mới.
4. **GIỮ NGUYÊN mọi nhóm KHÔNG thuộc N1–N4** (nhóm vùng, chiến dịch, "Khác"…) — không đụng tới.

**Hệ quả cho KH cũ:** KH đang ở "Khác" (nhóm chưa gán rổ nào) → ô phân khúc ở màn Sửa **để trống**; sale chọn N3 → **thêm** `BTNETSHOP` và **giữ nguyên** nhóm cũ (vì nhóm cũ không thuộc N1–N4). Không mất gì.

Áp dụng helper này ở **cả web admin (`save_full`) lẫn luồng duyệt của App**.

### ⭐ Trả PHÂN KHÚC HIỆN TẠI của KH cho App (thiếu cái này thì màn Sửa mù)
Hiện App **chỉ dùng `segment` làm THAM SỐ LỌC** — model KH **không mang phân khúc của chính nó**. Hậu quả: mở màn Sửa KH, ô Phân khúc **trống trơn**, sale không biết KH đang là N mấy → dễ đổi nhầm.

- Viết helper **`segmentOfCustomer(cfg, customerGroups)`** → suy ra rổ (`N1`..`N4`) từ nhóm thực của KH; không thuộc rổ nào → **`null`** (KHÔNG trả `"KHAC"` ở ngữ cảnh gán — để App hiểu là *chưa phân khúc*).
- **Trả field `segment`** trong dữ liệu KH ở: **`rt.mobile.customer_360`** (bắt buộc — màn Sửa của App đọc từ đây) và `rt.customer.ext.detail()` (panel web admin). Cân nhắc thêm vào `sync_bootstrap/sync_delta` (customers) nếu rẻ.
- Panel **Quản lý điểm bán** hiển thị phân khúc hiện tại (vd `N3`) cạnh nhóm thực.

### Danh mục cho ô CHỌN (khác với chip lọc)
- Thêm method **`bt.saleman.segments_for_create()`** (hoặc tham số cho `customer_groups`) → trả **CHỈ N1–N4**, **KHÔNG có "Khác"** (Khác là rổ phần dư, không phải phân loại để gán).
- **Nhãn giữ nguyên `N1`, `N2`, `N3`, `N4`** — user xác nhận sale hiểu và muốn hiển thị đúng như vậy. **KHÔNG thêm chú thích tên nhóm thực.**
- `customer_groups()` (chip lọc) **giữ nguyên như cũ** — vẫn có "Khác".

---

## PHẦN 2 — Cột mới + phân luồng trường

### BE-1 · Migration `rt_customer_ext` — 3 cột mới
```js
zalo_phone:   { datatype: DATATYPES.SHORT_STRING, label: 'SĐT Zalo' },
zalo_account: { datatype: DATATYPES.SHORT_STRING, label: 'Tên TK Zalo' },
facebook_url: { datatype: DATATYPES.STRING,       label: 'Link Facebook' },
```

### BE-2 · ⚠️ CÁI BẪY DỄ SÓT NHẤT — `lib/points.js`
`splitCustomerFields()` phân luồng theo `GENERAL_FIELDS` / `EXT_FIELDS`. **Trường KHÔNG nằm trong 2 danh sách này sẽ bị ÂM THẦM BỎ QUA khi lưu** — không báo lỗi, chỉ mất dữ liệu.
- Thêm vào **`EXT_FIELDS`**: `'zalo_phone'`, `'zalo_account'`, `'facebook_url'`. (`contact_name` đã có.)
- `GENERAL_FIELDS` đã có `name`, `email`, `tax_code` → không cần sửa.
- Thêm nhãn vào **`FIELD_LABELS`** (cho tab Lịch sử): `zalo_phone: 'SĐT Zalo'`, `zalo_account: 'Tên TK Zalo'`, `facebook_url: 'Link Facebook'`.
- ⚠ `segment` **KHÔNG phải** field của bảng — nó được **resolve thành `groups` trước** khi ghi. Đừng đưa `segment` vào EXT_FIELDS.

### BE-3 · `bt.saleman.create_customer` — nhận đủ trường
Hiện chỉ nhận `name`, `contact_number`, `address_raw`, `ward_id`, `notes`. Bổ sung:
- **Chung** → `wh.customer`: `email`, `tax_code`; **`segment`** → resolve → `groups`.
- **Ext** → `rt_customer_ext`: `contact_name` (**chủ cửa hàng**), `zalo_phone`, `zalo_account`, `facebook_url`.
- Tái dùng **`splitCustomerFields()`**. Giữ ràng buộc cũ (`name` + `contact_number` + `ward_id` bắt buộc, **chặn trùng SĐT**).

### 🔴 BE-3b · TRƯỜNG BẮT BUỘC MỚI (user chốt) — `contact_name` + `segment`
| Đường | `contact_name` (Chủ cửa hàng) | `segment` (Nhóm KH N1–N4) |
|---|---|---|
| App **tạo** KH (`create_customer`) | ✅ **BẮT BUỘC** | ✅ **BẮT BUỘC** |
| App **sửa** KH (`customer_request_edit`) | ✅ **BẮT BUỘC** | ✅ **BẮT BUỘC** |
| Web admin **thêm/sửa** (`create_full`/`save_full`) | ✅ **BẮT BUỘC** | ✅ **BẮT BUỘC** |
| **Import Excel** (`import_points`) | ❌ **KHÔNG bắt buộc** | ❌ **KHÔNG bắt buộc** |

- ⚠️ **Quy tắc kiểm cho luồng SỬA (quan trọng — dễ làm sai):** `save_full` chỉ nhận **trường THAY ĐỔI**. Vì vậy **KHÔNG được kiểm "changes có chứa 2 trường này không"** — mà phải kiểm **SAU KHI ÁP changes, KH có đủ 2 trường không**:
  - KH đã có `contact_name`/`segment` sẵn + `changes` không đụng tới → **HỢP LỆ** (không chặn).
  - KH **chưa có** + `changes` cũng không cung cấp → **CHẶN**, báo lỗi rõ: `Vui lòng nhập Chủ cửa hàng` / `Vui lòng chọn Nhóm KH (N1–N4)`.
- ⚠️ **Kiểm NGAY ở `customer_request_edit`** (lúc sale gửi), **KHÔNG chỉ kiểm ở `approve()`**. Nếu chỉ chặn khi duyệt thì sale gửi xong tưởng OK, ASM mới phát hiện lỗi — quá muộn và khó hiểu.
- ⚠️ **`import_points` phải MIỄN TRỪ** — file DMS cũ không có 2 cột này; bắt buộc sẽ **làm vỡ toàn bộ luồng import** hiện có. Nếu logic kiểm nằm ở hàm dùng chung, phải có cờ bỏ qua cho import.
- **Validate nhẹ, chỉ khi có nhập** (để trống → không lỗi): `email` đúng định dạng; `tax_code` **10 hoặc 13 chữ số**; `facebook_url` là URL (tự thêm `https://` nếu thiếu); `zalo_phone` định dạng SĐT.

### BE-4 · Màn Quản lý điểm bán (`points.pug`) — hiển thị + SỬA được
> Đây chính là yêu cầu *"KH tạo ở App phải đưa về màn Quản lý điểm bán"*. Thêm ô ở App là **chưa đủ**.
- **Panel chi tiết**: hiển thị **Chủ cửa hàng · Nhóm KH (hiện cả phân khúc N-x và tên nhóm thực) · MST · Email · SĐT Zalo · Tên TK Zalo · Link FB**. Link FB render thành **liên kết bấm được**.
- **Chế độ Sửa** (`save_full`) + **form Thêm điểm bán** (`create_full`): có ô **chọn phân khúc N1–N4** (resolve như App) + các ô mới. **Giữ đồng bộ tập trường với App.**
- Danh sách điểm bán: cân nhắc thêm cột **Nhóm KH**.

---

## Test + DoD
- **Test phân giải (quan trọng nhất):** rổ có 1 nhóm → resolve đúng nhóm đó (N2 → `BTNETSIBUON`); rổ nhiều nhóm + có đánh dấu mặc định → dùng nhóm mặc định; rổ nhiều nhóm **chưa đánh dấu** → **NÉM LỖI** (không gán bừa); rổ rỗng → **NÉM LỖI**; config dạng mảng cũ → **vẫn đọc được** (tương thích ngược).
- Test `create_customer`: gửi `segment: 'N2'` → KH thuộc nhóm thực `BTNETSIBUON`; các trường mới vào đúng bảng; trùng SĐT → vẫn chặn.
- **Test BẮT BUỘC (BE-3b):** thiếu `contact_name` → lỗi rõ; thiếu `segment` → lỗi rõ (cả `create_customer` lẫn `create_full`).
- **Test SỬA (dễ sai nhất):** KH **đã có** `contact_name`+`segment` → sửa **mỗi SĐT** (changes không chứa 2 trường đó) → **PHẢI LƯU ĐƯỢC** (không chặn oan). KH **chưa có** `segment` → sửa mà không cung cấp → **CHẶN** với lỗi rõ.
- **Test `customer_request_edit`:** chặn **ngay lúc sale gửi**, không phải chờ tới `approve()`.
- **Test import MIỄN TRỪ:** `import_points` với file **không có** cột Chủ cửa hàng / Nhóm KH → **vẫn import thành công** (không bị chặn).
- Test `splitCustomerFields`: 3 trường mới → **ext**; `email`/`tax_code` → **general**.
- **Test hoán đổi nhóm (BẮT BUỘC — chống mất dữ liệu):** KH thuộc `BTNETSHOP` (N3) + `BTNET_PTH` (nhóm vùng) + `BTNET_HCPT` (chiến dịch) → đổi sang **N2** → KH thuộc `BTNETSIBUON` + **VẪN CÒN `BTNET_PTH` và `BTNET_HCPT`** (chỉ nhóm phân khúc cũ bị gỡ). KH ở "Khác" (nhóm không thuộc rổ nào) → chọn N3 → **thêm** `BTNETSHOP`, **nhóm cũ còn nguyên**.
- Test **màn Sửa KH cũ**: KH cũ có MST/Email/Zalo/FB/Chủ cửa hàng **trống** → sửa và **điền vào được** (đây là đường duy nhất để bổ sung dữ liệu cho KH đã tồn tại).
- Test luồng duyệt: sale sửa `segment` + `zalo_phone` → approve → nhóm thực đổi đúng (**không mất nhóm vùng**), ext cập nhật, tab Lịch sử hiện cũ→mới đúng nhãn tiếng Việt.
- Test `segments_for_create()`: trả **đúng N1–N4**, **KHÔNG có "Khác"**.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- `npm run dev`: Quản lý điểm bán → panel thấy đủ trường mới; Sửa lưu được; chọn N3 → KH vào nhóm `BTNETSHOP`.
- Commit tách theo phần. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **liệt kê chính xác tên field API** (đặc biệt: App gửi **`segment`**, KHÔNG gửi `groups`) để agent App nối đúng.
