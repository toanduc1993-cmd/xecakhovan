# Prompt — Agent BACKEND (lilog1-prod): Làm lại UI màn Phân khúc khách hàng (N1–N4)

> Copy TOÀN BỘ khối dưới dán vào Claude Code tại project **lilog1-prod**.
> ⚠️ **CHỈ ĐỔI GIAO DIỆN.** Định dạng dữ liệu lưu xuống **GIỮ NGUYÊN 100%** — BE/App **không đổi một dòng nào**.

---

Bạn là agent Backend dự án Đi tuyến (Lilog). Làm lại **giao diện** màn **Cài đặt → Phân khúc khách hàng (N1–N4)** (`modules/route/views/customer-segments.pug`).

## Bước 0 — Nhánh (bắt buộc)
1. `git status` — thay đổi dở dang không thuộc việc này → DỪNG, báo lại.
2. `git checkout prod && git pull origin prod`
3. `git checkout -b route/segments-ui` — xác nhận `git branch --show-current`.
- KHÔNG commit thẳng lên `prod`/`dev`. KHÔNG tự xóa nhánh nào.

---

## Vấn đề (user phản hồi)
> *"4 nhóm N1, N2, N3, N4 — tôi sẽ **search trong danh sách và chọn nhóm nào vào**. UI như bây giờ **rối mắt** quá."*

**Hiện tại:** bảng liệt kê **TOÀN BỘ ~115 nhóm khách hàng thực**, mỗi dòng 6 radio (N1/N2/N3/N4/Khác/Mặc định). Admin phải **cuộn qua cả trăm dòng** chỉ để gán **4 nhóm** — 111 dòng còn lại đều là "Khác", hoàn toàn là nhiễu.

**Bản chất công việc bị làm ngược:** thực tế admin nghĩ theo hướng *"N1 gồm nhóm nào?"*, chứ không phải *"nhóm BTNET_HCPT thuộc rổ nào?"*.

---

## 🔒 RÀNG BUỘC CỨNG — ĐỌC KỸ

### Định dạng dữ liệu lưu xuống PHẢI GIỮ NGUYÊN
UI mới **bắt buộc** dựng ra **đúng JSON này** (như hiện tại), đẩy vào `input[name=segments_json]` → POST → `res.setting 'bt.saleman.segments'`:
```json
{
  "N1": { "groups": ["BTNETKA"], "default": "BTNETKA" },
  "N2": { "groups": ["BTNETSIBUON"], "default": "BTNETSIBUON" },
  "N3": { "groups": [...], "default": ... },
  "N4": { "groups": [...], "default": ... }
}
```
- ⛔ **KHÔNG đổi** `controller.js` (`customer_segments` / `customer_segments_save`), **KHÔNG đổi** `lib/segments.js`, **KHÔNG đổi** BE/App đọc setting này.
- **Chỉ sửa file `.pug`** (view). Nếu buộc phải đụng chỗ khác → **DỪNG và báo lại**.

### Quy tắc nghiệp vụ giữ nguyên
- **Một nhóm chỉ thuộc ĐÚNG 1 rổ.** Đã ở N1 thì không được gán thêm vào N2/N3/N4.
- **"Khác" KHÔNG phải rổ để gán** — nó là **phần dư tự suy** (nhóm không thuộc N1–N4). **Bỏ hẳn cột "Khác"** khỏi giao diện chọn.
- **Nhóm mặc định khi tạo KH**: rổ có **đúng 1 nhóm** → nhóm đó **tự động là mặc định** (không bắt admin tích). Rổ có **>1 nhóm** → admin **phải chọn 1 nhóm mặc định**.

---

## Giao diện MỚI — đảo ngược cách nghĩ

**Bỏ bảng ~115 dòng. Thay bằng 4 khối (card): N1 · N2 · N3 · N4.** Mỗi khối:

1. **Tiêu đề**: `N1` + số nhóm đang gán (vd `N1 · 1 nhóm`).
2. **Danh sách nhóm đã gán** — dạng **chip**: `BTNETKA — BTNET- Key Account` `✕`
   - Chip có nút **✕** để gỡ khỏi rổ.
   - Rổ **>1 nhóm** → mỗi chip có ô chọn **"mặc định khi tạo KH"** (radio trong phạm vi rổ đó). Rổ **1 nhóm** → hiện nhãn nhỏ **"mặc định"**, không cần thao tác.
3. **Ô TÌM KIẾM để thêm nhóm** (chính là thứ user yêu cầu):
   - Gõ **mã hoặc tên nhóm** → hiện gợi ý.
   - **Chỉ gợi ý nhóm CHƯA thuộc rổ nào** (đã ở rổ khác thì không hiện — hoặc hiện mờ kèm chú thích *"đang ở N2"*, **không cho chọn**).
   - **Bỏ dấu tiếng Việt** khi tìm (gõ `key account` ra `BTNET- Key Account`).
   - Chọn → thành chip trong rổ, biến khỏi gợi ý của các rổ khác.
4. Rổ **rỗng** → hiện gợi ý nhẹ: *"Chưa có nhóm nào — tìm và thêm nhóm vào phân khúc này"*.

**Khối "Khác" (chỉ để XEM, không gán):**
- Một dòng tóm tắt: *"**Khác**: N nhóm chưa gán phân khúc"* + nút **thu gọn/mở rộng** để xem danh sách (chỉ đọc).
- **KHÔNG** cho gán trực tiếp vào Khác — muốn bỏ nhóm khỏi N1–N4 thì bấm **✕** trên chip, nó **tự rơi về Khác**.

**Nút Lưu** ở cuối, giữ nguyên cơ chế submit hiện có.

---

## Yêu cầu kỹ thuật
- **Toàn bộ danh sách nhóm** (~115) đã được server render sẵn → **giữ nguyên**, chỉ **đổi cách hiển thị**. Tìm kiếm chạy **client-side**, **KHÔNG gọi thêm API**.
- **Xác thực trước khi lưu:**
  - Rổ có **>1 nhóm** mà **chưa chọn mặc định** → **CHẶN LƯU**, báo rõ rổ nào.
  - Một nhóm lọt vào **2 rổ** → chặn (đáng lẽ UI đã ngăn, nhưng vẫn phải kiểm).
- Nếu view có gọi `common-model-*` → **dùng helper `callApi`** (kiểm `res.body.ok`), **KHÔNG** gọi `$http` trực tiếp — tránh lặp lại bug "báo thành công giả".
- Giữ **phần giải thích** ở đầu màn (App chỉ hiện 5 chip N1–N4 + Khác…), nhưng viết **ngắn gọn hơn**.

## ⛔ KHÔNG làm
- KHÔNG đổi định dạng setting `bt.saleman.segments`.
- KHÔNG đổi `controller.js`, `lib/segments.js`, hay bất kỳ chỗ nào **đọc** setting này (`customer_groups`, `segments_for_create`, `applySegmentGroup`, `segmentOfCustomer`…).
- KHÔNG đổi nhãn hiển thị **N1/N2/N3/N4** (user đã chốt: sale quen dùng đúng tên này).

---

## Test + DoD
- 🔺 **Bằng chứng KHÔNG vỡ contract:** cấu hình hiện tại (N1=`BTNETKA`, N2=`BTNETSIBUON`, N3=`BTNETSHOP`, N4=`BTNETMC`) → **mở màn mới lên hiện ĐÚNG như vậy**; bấm **Lưu mà không đổi gì** → JSON lưu xuống **y hệt trước** (so sánh chuỗi setting trước/sau).
- Tìm kiếm: gõ **mã** hoặc **tên**, **có dấu và không dấu**, đều ra đúng nhóm.
- Nhóm đã ở N1 → **không xuất hiện** trong gợi ý của N2/N3/N4.
- Bấm **✕** trên chip → nhóm rơi về **Khác** (số đếm Khác tăng 1).
- Rổ **1 nhóm** → tự là mặc định, không phải tích.
- Rổ **>1 nhóm** mà **chưa chọn mặc định** → **không lưu được**, báo rõ rổ nào.
- Sau khi lưu: **App tạo KH chọn N2 → vẫn gán đúng nhóm thực** (bằng chứng contract nguyên vẹn).
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- `npm run dev` kiểm tay toàn bộ luồng trên.
- Commit: `feat(route): làm lại UI Phân khúc khách hàng — 4 rổ + tìm-và-chọn nhóm (contract giữ nguyên)`. Push nhánh + PR vào `prod`.
- Kết thúc: tóm tắt + test/lint + **xác nhận chỉ sửa file `.pug`**, không đụng controller/lib/BE/App.
