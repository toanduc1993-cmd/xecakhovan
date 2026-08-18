# Import địa chỉ khách hàng từ file tuyến giao hàng

Tách địa chỉ thô trong file Excel danh sách tuyến giao hàng, map sang đơn vị hành
chính 2 cấp (sau sáp nhập 1.7.2025), rồi import vào `res_address` và gắn vào
`wh_customer`.

Quy trình 2 bước, tách rời nhau:

```
Excel ──(1) build_address_import.py──> res-address.json ──(2) import_customer_address.js──> DB
         Python, offline, không đụng DB              Node, chạy trên server, ghi DB
```

Bước 1 chạy ở máy dev (không cần DB). Bước 2 copy lên server production chạy standalone.

---

## Files

| File | Vai trò |
|---|---|
| `DANH SÁCH TUYẾN GIAO HÀNG CÁC KÊNH (New).xlsx` | Nguồn. **Chỉ đọc sheet 1** (`Địa chỉ kho Bưu Điện`) |
| `address-entity.csv` | Bảng đơn vị hành chính tham chiếu (export từ `res_address_entity`) |
| `build_address_import.py` | Bước 1 — tách + map địa chỉ |
| `res-address.json` | **Output chính**, đầu vào của bước 2 |
| `address-import.csv` | Output đối soát — 1 dòng/khách, kèm địa chỉ thô + cách map |
| `address-review.csv` | Output — các dòng không map tự động được, nhập tay |
| `logs/` | Log các lần chạy import (đã nằm trong `.gitignore`) |
| `../import_customer_address.js` | Bước 2 — import vào DB + rollback |

---

## Bước 1 — Sinh dữ liệu từ Excel

```bash
python3 scripts/dia-chi-db/build_address_import.py
```

Yêu cầu: `python3` + `openpyxl`. Không cần DB, không cần biến môi trường.

Kết quả lần chạy gần nhất:

```
tổng dòng có địa chỉ : 637
map tự động (ok)     : 598   -> address-import.csv
địa chỉ duy nhất     : 564   -> res-address.json
cần review           : 39    -> address-review.csv
```

### Script đọc gì trong Excel

Sheet 1, dữ liệu bắt đầu từ dòng 4:

| Cột | Nội dung | Dùng làm |
|---|---|---|
| B | Mã đơn vị trên V4 | `wh_customer.code` |
| C | Tên đơn vị | `wh_customer.name` |
| **D** | **Địa chỉ mới** | **địa chỉ thô cần tách** |
| E | Bưu điện tỉnh/Trung tâm | gợi ý tỉnh khi cột D thiếu tên tỉnh |
| G | Số điện thoại liên hệ | `wh_customer.contact_number` |

Đổi sheet / đổi cột thì sửa hằng số `COL_*` và `wb.worksheets[:1]` trong `read_rows()`.

### Cách tách địa chỉ

Việt Nam từ 1.7.2025 chỉ còn 2 cấp, nên địa chỉ được tách thành `line1 | xã/phường | tỉnh`,
`district_id` luôn = 1 (bản ghi "Không có") — đúng quy ước trong `core/db/models/res.address.js`.

Các điểm đã xử lý, **đừng gỡ nếu không có lý do**:

- **Tên tỉnh cũ** còn nhiều trong cột D (Nam Định, Ninh Thuận, Bà Rịa–Vũng Tàu…) → bảng
  `LEGACY_PROVINCE` map 63 tỉnh cũ về 34 tỉnh mới.
- **Khớp có dấu trước, bỏ dấu sau.** Bỏ dấu ngay từ đầu sẽ lẫn Ba Tơ/Ba Tô, Mỹ Tho/Mỹ Thọ,
  Tân Thạnh/Tân Thành.
- **Tên đường trùng tên tỉnh** ("184 Đường Hồ Chí Minh") bị chặn bởi `STREET_WORD`, không
  nhận nhầm là tỉnh. Nhưng "thành phố Huế" thì vẫn nhận (loại trừ `thanh pho`).
- **Phường mới đặt theo tên tỉnh cũ** (Phường Bắc Giang, Phường Kon Tum, Phường Sài Gòn)
  vẫn nhận đúng khi có tiền tố "phường" — guard tên tỉnh chỉ áp cho đoạn không tiền tố.
- **Viết tắt `p.` / `tt.` / `tx.`** bắt buộc có dấu chấm hoặc khoảng trắng ngay sau, nếu
  không "p" sẽ ăn mất chữ đầu của mọi tên bắt đầu bằng p ("Phù Cát" → "hù Cát").
- Thiếu tỉnh trong cột D thì lấy từ cột E. Xã/phường khớp được trong tỉnh đó nên tự kiểm chứng.

Cột `ward_match` trong `address-import.csv` cho biết cách map: `prefix` (có tiền tố xã/phường,
tin cậy nhất), `bare` (đoạn không tiền tố nhưng trùng đúng tên), `scan-prefix` (tìm thấy giữa
chuỗi không dấu phẩy).

### 39 dòng cần review

Phần lớn **không phải lỗi parser** mà là đơn vị hành chính cũ đã bị xoá sau sáp nhập, không
có trong `address-entity.csv` nên không map bằng tên được: TT Chư Ty, TT Ia Kha (Gia Lai),
TT Gôi, TT Ngô Đồng (Nam Định), Phường Cốc Lếu (Lào Cai), Phường Kỳ Lừa (Lạng Sơn),
Phường 1/3/6 (Vĩnh Long, Cần Thơ)… Cộng thêm vài dòng gõ sai và vài dòng địa chỉ thô
không có cấp xã.

Nhóm này nhập tay. Nếu muốn đẩy nốt vào DB thì bổ sung chúng vào `res-address.json`
theo đúng cấu trúc rồi chạy lại bước 2 — phần đã import sẽ được nhận là "đã đúng sẵn".

---

## Bước 2 — Import vào DB

```bash
# copy 2 file lên server: scripts/import_customer_address.js + scripts/dia-chi-db/res-address.json
SA_CONFIG=production node scripts/import_customer_address.js            # DRY-RUN, xem trước
SA_CONFIG=production node scripts/import_customer_address.js --apply    # chạy thật
```

Config đọc qua `config/index.js` → `process.env.SA_CONFIG`, không hardcode connection string.
**Mặc định là dry-run** — không có `--apply` thì không ghi gì.

| Tuỳ chọn | Ý nghĩa |
|---|---|
| `--apply` | Ghi thật (mặc định chỉ xem trước) |
| `--overwrite` | Ghi đè cả khách đã có địa chỉ khác (mặc định bỏ qua) |
| `--limit N` | Chỉ xử lý N bản ghi địa chỉ đầu — dùng để thử trước trên production |
| `--data <path>` | File dữ liệu khác (mặc định `scripts/dia-chi-db/res-address.json`) |
| `--log <path>` | File log khác (mặc định `scripts/dia-chi-db/logs/import-address-<ts>.jsonl`) |
| `--rollback <file>` | Hoàn tác theo log |

### Script làm gì

- **Địa chỉ**: tìm theo `(ward_id, line1)`, chưa có thì tạo. Không tạo trùng.
- **Khách hàng**: tìm theo `code`; chưa có thì **tạo mới** rồi gắn địa chỉ.
- **Khách đã có địa chỉ khác**: mặc định bỏ qua và liệt kê ra. Cần `--overwrite` mới đè.
- **Idempotent**: chạy lại lần 2 báo "đã đúng sẵn", không ghi thêm.

### ⚠ Không dùng id trong file — phân giải theo TÊN

`ward_id` / `province_id` trong `res-address.json` là id của DB nơi export
`address-entity.csv`. **DB khác đánh id hoàn toàn khác.** Đã gặp thật trên lab:
`id 11393` = "Phường Hoàn Kiếm" ở bản export nhưng = "Phường Đống Đa" ở DB lab — **0/564
id trùng nhau**. Ghi theo id trong file thì toàn bộ tỉnh/xã sẽ sai.

Vì vậy script tra `res_address_entity` của **chính DB đích** theo tên tỉnh + tên xã, id trong
file chỉ dùng để đối chiếu và báo cáo. Khi chạy sẽ in:

```
Phân giải được   : 564/564
Trùng id với file: 0/564 — dùng id của DB này, KHÔNG dùng id trong file
```

Dòng nào không phân giải được (tên tỉnh/xã không có trong DB đích, hoặc trùng nhiều bản ghi)
sẽ bị **bỏ qua và liệt kê ra**, không ghi bừa.

---

## Rollback

Mỗi thao tác ghi 1 dòng JSONL, flush ngay từng dòng — crash giữa chừng vẫn hoàn tác được.
Mỗi lần gắn địa chỉ đều lưu giá trị **trước khi gắn**:

```json
{"action":"customer.link","customer_id":856,"code":"110021",
 "before":{"address":null,"address_raw":null},
 "after":{"address":17154,"address_raw":"75 Đinh Tiên Hoàng phường Hoàn Kiếm Hà Nội"}}
```

```bash
SA_CONFIG=production node scripts/import_customer_address.js --rollback logs/xxx.jsonl
SA_CONFIG=production node scripts/import_customer_address.js --rollback logs/xxx.jsonl --apply
```

Đi ngược log: khôi phục địa chỉ cũ → xoá khách đã tạo → xoá địa chỉ đã tạo (chỉ xoá khi
không còn khách nào dùng).

Guard an toàn:
- Log thuộc DB khác với config hiện tại → **dừng ngay**.
- Địa chỉ hiện tại khác giá trị script đã đặt (ai đó sửa sau đó) → **bỏ qua, không đè**.
- Bản ghi đã bị xoá rồi → bỏ qua, không báo lỗi (chạy rollback 2 lần vẫn an toàn).

---

## Lưu ý kỹ thuật

**`Model.write()` không gán được NULL.** `base.validate()` xoá mọi field có giá trị `null`
khỏi payload, còn `wh.customer.write()` lại quy `''` về `null` (vì `'' == 0`) — nên không
đường nào qua model gỡ được `address` về NULL. Phần khôi phục trong rollback vì vậy dùng
`UPDATE` tham số hoá trực tiếp (`restoreCustomer()`). Đường ghi xuôi vẫn qua model bình thường.
Đừng "dọn dẹp" chỗ này thành `Customer.write()` — rollback sẽ im lặng không làm gì.

**Log level.** `config/dev.js` để `debug` → in mọi câu SQL, lấp mất output. Script tự hạ
xuống `info` khi thấy `debug`/`trace`.

**SĐT.** Cột G là số của nhân sự phụ trách kho, nhiều khách cùng kho dùng chung một số.
Chỉ set khi **tạo khách mới**, không đè lên khách đã có.

---

## Đã kiểm chứng

Chạy full cycle trên DB lab: apply 3 bản ghi → kiểm tra DB → rollback → kiểm tra DB.
Trở về đúng nguyên trạng, 0 lỗi, không còn bản ghi dư. Chạy apply 2 lần liên tiếp cho kết
quả "tạo mới 0, đã đúng sẵn 8" — idempotent.

Kiểm tra dữ liệu trong `res-address.json`: 0 bản ghi sai tham chiếu (`ward.parent ==
province_id`), 0 `line1` rỗng, 0 `line1` còn sót tên tỉnh, `district_id` = 1 toàn bộ.
