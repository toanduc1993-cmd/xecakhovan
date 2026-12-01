# Ghi chú phát hành – YCBS-03 đợt 1 (máy chủ XECA Kho vận)

| Mục | Nội dung |
|---|---|
| Gửi | Đội triển khai XECA Kho vận; Đối soát; Ban sản phẩm; Đội quản trị Lilog (câu hỏi ở mục A.7) |
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2; quyết định Ban sản phẩm ngày 01/12/2026 về cách tính bảng kê |
| Kho mã | `xecakhovan`: nhánh `feature/ycbs03-goi-b-bang-ke-thang` (Gói B), `feature/ycbs03-goi-a-phieu-in` (Gói A). `integ-XECA` (gói `@liberico-ai/integ-xeca` 2.0.0): nhánh `feature/ycbs03-goi-a-nguoi-nhan` |
| Nội dung | Gói B – Bảng kê tháng (YC3-09); Gói A – Phiếu xuất kho, tờ khai, người nhận tại bưu điện (YC3-07). Gói H, J bổ sung sau |
| Đặc tả chi tiết | `docs/xeca/spec/SPEC-ycbs03-goi-B-bang-ke-thang.md`, `docs/xeca/spec/SPEC-ycbs03-goi-A-phieu-in-nguoi-nhan.md` |

---

## Gói B – Bảng kê tháng (YC3-09)

### B.1. Thay đổi người dùng sẽ thấy

- Màn hình Bảng kê tháng luôn có kỳ của tháng hiện tại ở trạng thái **Tạm tính**, cập nhật mỗi 2 phút. Kỳ tạm tính không chốt, không xác nhận được.
- Bảng kê kỳ trước được lập Nháp tự động theo giờ Việt Nam; lỡ ngày 01 thì lần chạy sau tự bù.
- Mỗi đối tác chỉ thấy bảng kê của mình; BTCOM chỉ thấy chủ hàng mình; Đối soát thấy tất cả; Quản trị không xem bảng kê.
- **Cách tính mới (từ 01/12/2026):** lượt phí chính phát sinh khi **nhập kho trung chuyển (bước 12)**, theo số thực nhập. Giao thành công ở bước 18 **không** còn tính phí; giao lại từ lần 2 và trả về kho vẫn tính.
- Cột mới, bộ lọc, nút "Xuất Excel"; Phần thông tin liệt kê dòng thiếu / hỏng / hết hạn khi nhập kho kèm số biên bản chênh lệch.
- Khi Đối soát chốt bảng kê: tin Telegram gửi nhóm XECA và nhóm của bên liên quan (kỳ, tổng tiền, hạn phản hồi 05 ngày làm việc).

> **⚠ Cảnh báo cho Ban sản phẩm:** sau khi chạy lệnh chuyển đổi (bước 5–6 dưới đây), **số tiền kỳ 11/2026 của từng bên sẽ đổi** so với bảng kê nháp đang hiện (lượt giao thành công bị thay bằng lượt nhập kho). **Ban sản phẩm báo trước cho đối tác và BTCOM** trước khi họ mở lại màn hình.

### B.2. Trình tự bắt buộc

Làm **đúng thứ tự**. Không bỏ bước, không đảo bước.

| Bước | Ai | Việc | Đạt khi |
|---|---|---|---|
| 1 | Đội triển khai → Đối soát | Báo Đối soát **không chốt kỳ 11/2026** tới khi xong bước 7 | Đối soát xác nhận. Nếu kỳ đã chốt, lệnh chuyển đổi bỏ qua kỳ đó và kỳ 11 giữ cách tính cũ |
| 2 | Vận hành XECA | Gán tài khoản (mục B.3) | Hai truy vấn ở mục B.3 trả về **không dòng nào** |
| 3 | Đội triển khai | Phát hành **ngoài giờ làm việc: trước 07:00 hoặc sau 19:00**. Việc tạo lại bảng tổng hợp chặn màn hình Bảng kê tháng vài giây | — |
| 4 | Đội triển khai | `deploy/gcp/deploy.sh` từ nhánh trên: dựng ảnh → **chạy thử đồng bộ bảng** → đọc kết quả, so với mục B.4 → trả lời `y` để đồng bộ → cập nhật ứng dụng | Kết quả chạy thử khớp mục B.4, không có lệnh mất dữ liệu |
| 5 | Đội triển khai | **Chạy thử lệnh chuyển đổi** (không ghi): `deploy/gcp/setup-job.sh 'node modules/xeca-khovan/scripts/ycbs03-convert-charges.js'`. Gửi **toàn văn kết quả** cho Ban sản phẩm | Kết quả in "CHẠY THỬ — KHÔNG GHI", có bảng trước / sau cho từng kỳ, từng bên |
| 6 | Ban sản phẩm → Đội triển khai | Ban sản phẩm xem, **đồng ý bằng văn bản** (tin nhắn, thư). Có đồng ý mới chạy: `deploy/gcp/setup-job.sh 'node modules/xeca-khovan/scripts/ycbs03-convert-charges.js --apply --yes'` | Kết quả in "ĐÃ GHI", số lượt tạo / vô hiệu **bằng** bản chạy thử ở bước 5 |
| 7 | Đội triển khai + Đối soát | Kiểm tổng tiền kỳ 11 của từng bên (mục B.5) | Tổng trên màn hình và trong cơ sở dữ liệu **bằng cột "Sau"** của kết quả bước 6 |
| 8 | Đội triển khai | Báo Đối soát được chốt kỳ 11/2026 | — |

Ghi chú cho bước 5–6:
- `setup-job.sh` chạy lệnh trong cụm, cùng ảnh vừa phát hành. Nó coi mọi lệnh khác `dryrun` là lệnh ghi nên sẽ hỏi `y/n` cả ở bước 5. Trả lời `y`: bản thân lệnh chuyển đổi **không ghi** khi thiếu `--apply`, vì nó tính trong một giao dịch rồi huỷ.
- Phải chạy **ngay sau** bước 4. Mã cũ vẫn ghi lượt "giao thành công" tới lúc ảnh mới chạy.
- Lệnh chạy lại nhiều lần cho cùng kết quả. Lần thứ hai với `--apply` phải in "Lượt nhập kho tạo mới: 0", "Lượt giao thành công vô hiệu: 0".
- `--yes` bắt buộc khi ghi trên cơ sở dữ liệu không phải `*_test`.

### B.3. Việc phải làm trước khi phát hành: gán tài khoản

Sau phát hành, người xem phía đối tác **chỉ thấy bảng kê khi đã được gán kho trung chuyển**, và người xem phía BTCOM chỉ thấy khi đã được gán chủ hàng. Tài khoản chưa gán sẽ thấy màn hình trống.

1. Gán kho trung chuyển cho **mọi tài khoản có vai trò "XECA - Đối tác xem"** và "XECA - Vận hành đối tác": màn hình *Kho trung chuyển* → chọn kho → Thành viên.
2. Gán chủ hàng cho mọi tài khoản "XECA - BTCOM xem": danh mục chủ hàng → người dùng của chủ hàng.

Truy vấn kiểm (chỉ đọc). Cả hai phải trả về **không dòng nào** trước khi phát hành:

```sql
-- Tài khoản đối tác chưa gán kho trung chuyển
SELECT a.username, r.name FROM account a JOIN account_role ar ON ar.user_id = a.id JOIN role r ON r.id = ar.role_id
 WHERE a.active AND r.name IN ('XECA - Đối tác xem', 'XECA - Vận hành đối tác')
   AND NOT EXISTS (SELECT 1 FROM kv_hub_user hu WHERE hu.party = a.party_id);
-- Tài khoản BTCOM xem chưa gán chủ hàng
SELECT a.username FROM account a JOIN account_role ar ON ar.user_id = a.id JOIN role r ON r.id = ar.role_id
 WHERE a.active AND r.name = 'XECA - BTCOM xem'
   AND NOT EXISTS (SELECT 1 FROM wh_storer_user su WHERE su.party = a.party_id);
-- Bảng kê trùng (nếu có: báo Đối soát; đồng bộ vẫn chạy được, chỉ chưa tạo chỉ mục duy nhất)
SELECT relation, COALESCE(party, ''), period, count(*) FROM kv_statement GROUP BY 1, 2, 3 HAVING count(*) > 1;
```

### B.4. Đồng bộ bảng: kết quả chạy thử mong đợi

`deploy.sh` tự chạy `setup.js db --dryrun -M xeca-khovan` bằng ảnh mới. Mong đợi **đúng các dòng sau** (thứ tự có thể khác), và dòng tổng kết "Không có lệnh nào làm mất dữ liệu":

```
kv.charge ADD COLUMN voids UUID
kv.charge CREATE UNIQUE INDEX IF NOT EXISTS kv_charge_stock_in_unique ON kv_charge (request) WHERE kind = 'stock_in'
kv.charge CREATE UNIQUE INDEX IF NOT EXISTS kv_charge_void_unique ON kv_charge (voids) WHERE kind = 'void'
kv.charge DO $$ BEGIN ... DROP MATERIALIZED VIEW kv_mv_charge_month; ... END $$
kv.charge CREATE MATERIALIZED VIEW IF NOT EXISTS kv_mv_charge_month AS ...
kv.charge CREATE UNIQUE INDEX IF NOT EXISTS kv_mv_charge_month_charge_relation_unique ON kv_mv_charge_month (charge, relation)
kv.charge CREATE INDEX IF NOT EXISTS kv_mv_charge_month_period_index ON kv_mv_charge_month (period, relation, party)
kv.statement DO $$ BEGIN ... CREATE UNIQUE INDEX kv_statement_relation_party_period_unique ... END $$
```

- Không thêm hoặc xoá cột nào ngoài `kv_charge.voids`.
- `DROP MATERIALIZED VIEW` chỉ xoá **bảng tổng hợp dẫn xuất**, được tạo lại ngay ở dòng sau từ `kv_charge`, nên không mất dữ liệu. Lệnh này chặn màn hình Bảng kê tháng vài giây, một lần; vì vậy mới phải phát hành ngoài giờ.
- Kết quả **có thêm** dòng `DROP COLUMN` hoặc lệnh lạ: **dừng**, không đồng bộ, báo nhóm phát triển.
- Chạy thử lại sau khi đồng bộ: không còn dòng nào.

### B.5. Kiểm sau phát hành

1. **Tổng tiền kỳ 11/2026 của từng bên** (bước 7). Hai truy vấn phải khớp nhau và khớp cột "Sau" của lệnh chuyển đổi:
   ```sql
   SELECT relation, party, status, total, total_kg FROM kv_statement WHERE period = '2026-11' ORDER BY relation, party;
   SELECT relation, party, count(*) FILTER (WHERE kind <> 'adjustment') AS so_luot, sum(weight_kg) AS kg, sum(amount) AS tien
     FROM kv_mv_charge_month WHERE period = '2026-11' GROUP BY relation, party ORDER BY relation, party;
   ```
   Kỳ 11 không còn dòng "Giao thành công" trên màn hình; có các dòng "Nhập kho trung chuyển".
2. **Vai trò:** khởi động lại xong, vai trò "XECA - Vận hành đối tác" có quyền "Xác nhận bảng kê XECA – đối tác" (`kv_statement_partner`).
3. **Màn hình:** đăng nhập một tài khoản Vận hành đối tác, một tài khoản BTCOM xem, một tài khoản Đối soát. Mỗi tài khoản chỉ thấy đúng phạm vi; kỳ 12/2026 ở trạng thái Tạm tính; "Xuất Excel" tải được tệp.
4. **Việc nền:** trong 5 phút sau khi ứng dụng chạy, bảng kê kỳ 12/2026 có trạng thái `provisional`; nhật ký ứng dụng không có lỗi `kv statement refresh`.
5. **Nhập kho mới:** sau đơn chặng 1 đầu tiên được nhập kho trung chuyển, `kv_charge` có đúng một dòng `kind = 'stock_in'` cho đơn đó, và trong 5 phút dòng đó có trên kỳ tạm tính.
6. **Telegram:** ghép nhóm Telegram cho kho trung chuyển và chủ hàng (gói G việc 1) để nhận tin chốt bảng kê.

### B.6. Bảng bật / tắt loại lượt phí

- **Vị trí:** `modules/xeca-khovan/lib/billing.js`, hằng `CHARGEABLE`:
  ```js
  const CHARGEABLE = Object.freeze({stock_in: true, delivered: false, redelivery: true, returned: true});
  ```
  `stock_in` là nhập kho trung chuyển ở bước 12; `delivered` là giao thành công ở bước 18; `redelivery` là giao lại từ lần 2; `returned` là trả về kho.
- **Nguyên tắc:**
  - Chỉ đổi khi có **quyết định bằng văn bản của Ban sản phẩm**.
  - **Không đổi giữa kỳ.** Đổi thì có hiệu lực từ ngày đầu kỳ sau, phát hành trước ngày đó. Đổi giữa kỳ làm một kỳ có hai cách tính.
  - Đổi qua sửa mã, có kiểm thử (`test/test_charge_policy.js` khẳng định giá trị hiện tại) và phát hành như bình thường. Không có thiết lập trên giao diện, có chủ đích.
  - Bật lại `delivered` trong khi vẫn bật `stock_in` là **tính hai lần** cho cùng một đơn.

### B.7. Cách quay lui nếu phát hành lỗi

1. **Đưa máy chủ về ảnh trước:** `deploy/gcp/deploy.sh --rollback`. Lệnh này chỉ đổi ảnh, không đụng cơ sở dữ liệu.
2. **Không chạy đồng bộ bảng bằng ảnh cũ.** Model cũ không có cột `kv_charge.voids`, nên `setup.js db --sync` của ảnh cũ sẽ tìm cách **xoá cột này**. Cấu trúc bảng mới để nguyên vẫn dùng được với mã cũ:
   - bảng tổng hợp mới chỉ có thêm cột, và đã bỏ sẵn các lượt bị vô hiệu;
   - các chỉ mục mới không ảnh hưởng mã cũ.
3. **⚠ Gỡ quyền `kv_statement_partner` khỏi vai trò "XECA - Vận hành đối tác"** trên màn hình Vai trò, **ngay sau bước 1**. Mã cũ chỉ bổ sung quyền, không gỡ. Mã cũ cũng **không lọc bảng kê theo đối tác**. Nếu không gỡ, mọi Vận hành đối tác sẽ thấy bảng kê và **đơn giá của mọi đối tác**.
4. **Xoá bảng kê Tạm tính.** Mã cũ không biết trạng thái này và ngày 01 sẽ không chuyển chúng thành Nháp. Đây là số liệu dẫn xuất, không có phản hồi gắn kèm (phản hồi chỉ gắn bảng kê đã chốt); mã cũ sẽ lập lại Nháp:
   ```sql
   DELETE FROM kv_statement WHERE status = 'provisional';
   ```
5. **Lượt phí ghi theo cách mới:** cột `kv_charge.voids` và các dòng `kind = 'void'` / `'stock_in'`. **Ban sản phẩm quyết định** một trong hai hướng:
   - **(a) Sẽ phát hành lại bản mới trong cùng kỳ:** để nguyên mọi dòng. Khi phát hành lại, chạy lại lệnh chuyển đổi (bước 5–7); lệnh chạy lại không tạo trùng.
   - **(b) Quay hẳn về cách tính cũ:** mã cũ vẫn ghi "giao thành công". Phải gỡ các dòng theo cách mới, **chỉ ở kỳ chưa chốt**, để không tính hai lần (nhập kho + giao thành công). Xem trước:
     ```sql
     SELECT period, kind, created_by = 'ycbs03-convert' AS do_lenh_chuyen_doi, count(*), sum(weight_kg)
       FROM kv_charge WHERE kind IN ('void', 'stock_in') GROUP BY 1, 2, 3 ORDER BY 1, 2;
     ```
     Rồi xoá, trong **một giao dịch**, chỉ các kỳ chưa có bảng kê đã chốt. Đây là ngoại lệ duy nhất của nguyên tắc "`kv_charge` chỉ thêm": hoàn tác một lệnh chuyển đổi, có người duyệt và ghi lại.
     ```sql
     BEGIN;
     DELETE FROM kv_charge c
      WHERE c.kind IN ('void', 'stock_in')
        AND NOT EXISTS (SELECT 1 FROM kv_statement s WHERE s.period = c.period AND s.status NOT IN ('draft', 'provisional'));
     -- kiểm số dòng đã xoá khớp bản xem trước, rồi:
     COMMIT;
     ```
     Bỏ dòng `void` thì các lượt "giao thành công" cũ tự có hiệu lực lại sau lần làm mới bảng tổng hợp tiếp theo của mã cũ: việc hằng ngày, hoặc khi chốt.
   - Cột `voids` để nguyên ở cả hai hướng, vì xoá cột phải đi qua bản phát hành có duyệt. Khi bản mới được phát hành lại, cột này được dùng tiếp.
6. **Báo Đối soát** không chốt kỳ đang mở tới khi số liệu đã được kiểm lại như mục B.5.

---

## Gói A – Phiếu xuất kho và tờ khai gửi hàng (YC3-07)

Gồm hai phần phát hành riêng: máy chủ XECA Kho vận và gói `@liberico-ai/integ-xeca` **2.0.0** trên Lilog BTCOM. Không đổi bảng dữ
liệu ở cả hai phía, không có migration. Có một thay đổi nhỏ **ngoài `modules/xeca-khovan`**, ở bộ in của lõi: xem mục A.6.

| Kho mã | Nhánh gói | Commit | Nội dung |
|---|---|---|---|
| `xecakhovan` | `feature/ycbs03-goi-a-phieu-in` | `8e7d788a` | Bộ in của lõi: tuỳ chọn `keep_footer` (ngoài mô-đun, commit riêng) |
| | | `265fe779` | Mô-đun `xeca-khovan`, `Dockerfile`, `.dockerignore`, đặc tả, hướng dẫn sử dụng |
| | | `ad80a30c` | Ghi chú phát hành phần Gói A |
| | | `2d633ff8` | Bộ in của lõi: tuỳ chọn `copy_page_total` (ngoài mô-đun, commit riêng) |
| | | `c6d95392` | Chân trang "Trang x/y" theo liên, khối lượng có dấu chấm phân cách nghìn |
| | | (commit kèm bảng này) | Cập nhật ghi chú phát hành |
| | `dot-1/ycbs03` | `ada28fa5`, lần gộp thứ hai sau bảng này | Gộp Gói A vào nhánh tích hợp |
| `integ-XECA` | `feature/ycbs03-goi-a-nguoi-nhan` | `30eb18b` | Bài kiểm thử `test_payload.js` không phụ thuộc múi giờ (chỉ sửa bài kiểm thử) |
| | | `94807a7` | Gói 2.0.0: kiểm người nhận, nhập đè, dữ liệu gửi XECA có `contact_name` / `contact_phone` |
| | `dot-1/ycbs03` | `5dbaf1e` | Gộp Gói A vào nhánh tích hợp |

Kiểm thử trước khi gộp (Node 22): vùng chứa Linux dựng từ `Dockerfile` — `xecakhovan` đơn vị 290/290, tích hợp trên `xeca_khovan_test`
65/65; `integ-XECA` 150/150 ở cả giờ quốc tế và giờ Việt Nam. Trên máy Mac, các bài in thật không chạy được (không có Aspose).

### A.1. Lỗi đang xảy ra trên môi trường chính thức: phiếu xuất kho in sai số tiền

**Hiện tượng.** Phiếu xuất kho đang in sai các ô tiền có giá trị từ 1.000 tới dưới 1.000.000 đồng:

| Ô | Giá trị đúng | Đang in |
|---|---|---|
| Giá (đơn giá) | 45.000 | 45 |
| Tiền của dòng hàng | 512.500 | 512,5 |
| Tổng tiền | 512.500 | 512,5 |

Giá trị từ 1.000.000 đồng trở lên in đúng. Dòng "Số tiền bằng chữ" luôn đúng, nên trên cùng một phiếu số và chữ không khớp nhau.

**Nguyên nhân.** Bộ in của lõi (`core/db/models/excel-worker.js`) đổi mọi chuỗi trông giống số thành số trước khi ghi vào ô. Mô-đun
truyền tiền dạng chuỗi có dấu chấm phân cách nghìn. Chuỗi chỉ có một dấu chấm ("45.000", "512.500") được đọc như số thập phân, thành 45
và 512,5. Chuỗi có từ hai dấu chấm ("1.125.000") không đọc được thành số nên được ghi nguyên văn và in đúng.

**Cách sửa trong bản này** (chỉ trong mô-đun, không sửa bộ in của lõi):
- Ô Giá và Tiền của dòng hàng nhận số nguyên đồng. Mẫu in gắn định dạng số `[>=1000000]#\.000\.000;[>=1000]#\.000;0`, in ra "45.000",
  "512.500", "1.125.000". Từ 1 tỷ đồng trở lên, mô-đun truyền chuỗi có dấu chấm, vì chuỗi này không bị bộ in đổi.
- Ô Tổng tiền ghi nguyên chuỗi.
- Số lượng của dòng hàng: số nguyên truyền dạng số, cột mang cùng định dạng có điều kiện ("1.396"); số lẻ truyền chuỗi có dấu phẩy
  ("1.396,5"), bộ in giữ nguyên. Ô tổng ghi nguyên chuỗi. Trọng lượng làm giống số lượng ("1.250,5", "1.250") — góp ý lần 4
  ("1250,5", "26,25").

**Phiếu đã in trước đây** vẫn giữ số sai. Mở lại phiếu trên XECA và in lại sẽ ra số đúng; dữ liệu đã lưu không sai.

**Mẫu do người dùng tự tải lên** (nếu có, xem A.3 bước 2) không có định dạng số mới. Với mẫu đó, ô Giá in "45000": đúng giá trị nhưng
thiếu dấu chấm, cho tới khi tải mẫu mới lên.

### A.2. Thay đổi người dùng sẽ thấy

**XECA Kho vận**
- **Phiếu xuất kho:**
  - khổ A4 ngang, bảng dùng hết chiều ngang trang;
  - 15 dòng hàng vừa một trang mỗi liên;
  - chân trang mọi trang: mã phiếu, tên liên, số trang và tổng số trang tính riêng trong từng liên, ví dụ
    "OUT.2612.0017 · Liên 1 · Trang 2/2";
  - số lượng, trọng lượng và các ô tổng từ 1.000 có dấu chấm phân cách nghìn ("1.396", "1.250,5", "3.037,5");
  - phiếu lập trước bản này in lại cũng ra đúng mẫu mới (các ô in tính lại từ bản chụp lúc in);
  - phiếu dài hơn sang trang thì lặp hàng tiêu đề bảng, và khối cuối phiếu (từ "Số tiền bằng chữ" tới tên người lập) luôn đi cùng
    dòng Tổng và ít nhất 3 dòng hàng cuối, không còn trang chỉ có chữ ký (mục A.6);
  - phông Tinos;
  - bỏ cột "Mã vụ việc";
  - họ tên và số điện thoại người nhận in thành hai dòng, số điện thoại ở dạng đã chuẩn hoá;
  - kho chưa khai mã số thuế thì để trống dòng mã số thuế, không in chữ "MST:";
  - năm ô ký chia đều chiều ngang trang.
- **Chặn in phiếu xuất kho khi điểm giao sai:**
  - Điều kiện chặn: thiếu hoặc là giá trị giữ chỗ ở một trong các ô tên bưu điện, địa chỉ, họ tên người nhận, số điện thoại.
  - Địa chỉ còn kiểm thêm đoạn đầu trước dấu phẩy đầu tiên, vì vậy "Không có, Hưng Bình, Vinh, Nghệ An" cũng bị chặn.
  - Số điện thoại phải có 9 tới 11 chữ số sau khi chuẩn hoá và không được là một chữ số lặp lại.
  - Thông báo nêu tên ô và giá trị đang có.
- **Tờ khai gửi hàng:**
  - số lượng và khối lượng in dấu phẩy thập phân, tối đa 3 chữ số thập phân, bỏ số 0 thừa; từ 1.000 có dấu chấm phân cách nghìn
    ("1.396", "1.465,8");
  - chân trang mọi trang: số tờ khai, tên liên, số trang / tổng số trang trong liên ("TK-KV1-261201-00001 · Liên 1 · Trang 1/1");
  - giá trị giữ chỗ chỉ hiện cảnh báo, không chặn cấp số.
- **Màn hình Kho trung chuyển:** không lưu được giá trị giữ chỗ hoặc số điện thoại sai định dạng ở phần thông tin tờ khai.
- **Máy chủ thiếu phông chữ in:** XECA từ chối in và báo "Máy chủ thiếu phông chữ in chứng từ". Đồng thời gửi chuông trên trang web cho
  các tài khoản có quyền `kv_manage` và tin Telegram tới nhóm XECA, tối đa một lần mỗi giờ.
- **Thiết lập mới** `xeca-khovan.print.invalid_values`: danh sách giá trị giữ chỗ, phân cách bằng dấu `|`. Mặc định là
  `Không có|Không|0|N/A|-|.`.

**Lilog BTCOM, gói 2.0.0**
- **Màn hình Tạo yêu cầu XECA, chặng 2:**
  - chọn phiếu xuất kho thì hiện người nhận sẽ gửi XECA cùng lỗi hoặc cảnh báo;
  - Vận hành BTCOM nhập đè được họ tên và số điện thoại ngay trên màn hình;
  - giá trị nhập đè chỉ ghi vào vận đơn, không sửa danh mục khách hàng, và được ghi vào lịch sử vận đơn.
- **Thiết lập mới:**
  - `integ.xeca.invalid_values`, cùng mặc định với phía XECA;
  - `integ.xeca.block_invalid_drop`, mặc định tắt: dữ liệu sai vẫn tạo lệnh, chỉ hiện cảnh báo.
- **Dữ liệu gửi XECA** có thêm `drop_point.contact_name` và `drop_point.contact_phone`; vẫn gửi `drop_point.contact` như cũ.

### A.3. Trình tự bắt buộc

1. **Phát hành XECA Kho vận trước.**
   - Bản này nhận cả dữ liệu cũ (`contact`) lẫn dữ liệu mới.
   - XECA bản cũ **từ chối cả yêu cầu** có `contact_name` / `contact_phone`, vì vậy gói 2.0.0 không được lên trước.
   - Ảnh phải dựng từ `Dockerfile` của bản này: ảnh mới cài `fontconfig` và phông Tinos.
   - Kiểm trong vùng chứa đang chạy: `fc-list Tinos` phải trả đủ 4 kiểu Regular, Bold, Italic, Bold Italic.
2. **Kiểm mẫu in trước khi phát hành** (truy vấn chỉ đọc trên cơ sở dữ liệu XECA):
   ```sql
   SELECT category, template, updated_at FROM res_printable WHERE category IN ('xk.printable.px', 'xk.printable.tokhai');
   ```
   - Nếu `template` là `modules/xeca-khovan/print-templates/...xlsx`: không phải làm gì, mẫu mới tự có hiệu lực.
   - Nếu `template` là đường dẫn khác (người dùng đã tải mẫu khác lên): sau phát hành, vào *Cài đặt hệ thống → Mẫu In*, tải lên
     `phieu-xuat-kho.xlsx` và `to-khai-gui-hang.xlsx` của bản này.
3. **Phát hành gói `@liberico-ai/integ-xeca` 2.0.0** trên Lilog BTCOM theo quy trình phát hành của gói (README của gói).
   - `install()` tự tạo hai thiết lập.
   - Để `integ.xeca.block_invalid_drop` tắt.
4. **Bật chặn sau:** khi BTCOM sửa xong danh mục khách hàng theo bản kê ở gói G việc 5, mới đặt `integ.xeca.block_invalid_drop = true`.

Các đợt sau đánh số 2.1.0 (đợt 2) và 2.2.0 (đợt 3), giữ cùng thứ tự: XECA Kho vận trước, gói sau. Cách đánh số này khác bảng mục 14
của tài liệu yêu cầu (1.1.0, 1.2.0, 1.3.0): thêm trường vào dữ liệu gửi là thay đổi major theo quy tắc phiên bản trong README của gói.

### A.4. Kiểm sau phát hành

- **Phiếu OUT.2611.3944:** in lại trên XECA. Khi điểm giao chưa sửa, đúng 2 lỗi phải hiện: địa chỉ "Không có" và số điện thoại
  "0000000000". Sửa điểm giao trên Lilog rồi in lại thì in được.
- **Ô tiền:** chọn một phiếu có đơn giá dưới 1.000.000 đồng; ô Giá, Tiền và Tổng tiền phải có dấu chấm phân cách nghìn và khớp số
  tiền bằng chữ.
- **Phông:** chạy `pdffonts` trên tệp PDF tải về; chỉ được có các phông Tinos, nhúng (cột `emb` là `yes`).
- **Khối chữ ký:** in một phiếu từ 16 dòng hàng trở lên; trang cuối mỗi liên phải có ít nhất 3 dòng hàng, dòng Tổng và đủ khối chữ ký.
  Mẫu phiếu xuất kho mặc định phải có tuỳ chọn (truy vấn chỉ đọc):
  ```sql
  SELECT category, read_options FROM res_printable WHERE category = 'xk.printable.px';
  ```
  Kết quả mong đợi với mẫu mặc định: `{"keep_footer":{"lines":"A13","last_row":23,"min_lines":3}}`. Mẫu người dùng tự tải lên giữ
  nguyên `read_options` cũ (không bật).
- **Phía Lilog:** tạo thử một lệnh chặng 2 từ phiếu xuất kho có người nhận đầy đủ. XECA phải nhận đủ `contact_name` và `contact_phone`.

### A.5. Cách quay lui

1. **Quay lui gói trước:** từ 2.0.0 về 1.0.0. XECA bản mới vẫn nhận dữ liệu của gói 1.0.0. Hai thiết lập mới để lại, không ảnh hưởng.
2. **Sau đó quay lui XECA Kho vận** về ảnh trước. Thứ tự này bắt buộc, vì XECA cũ từ chối dữ liệu của gói 2.0.0.
3. **Mẫu in:** nếu đã tải tay mẫu mới ở A.3 bước 2, tải lại mẫu cũ. Mẫu mặc định đi theo ảnh nên tự về bản cũ.
4. **Phiếu in bằng bản cũ** lại in sai ô tiền như mục A.1.
5. **Bộ in của lõi** về bản cũ cùng ảnh. Khoá `keep_footer`, `copy_page_total` còn lại trong `read_options` không gây lỗi: bộ in
   cũ bỏ qua khoá lạ, phiếu dài in như trước (có thể có trang chỉ còn tên người lập).

### A.6. Thay đổi ngoài `modules/xeca-khovan`: bộ in của lõi

| Mục | Nội dung |
|---|---|
| Tệp | `core/db/models/excel-worker.js` (bộ in dùng chung của mọi mẫu in Aspose) |
| Số dòng đổi | **thêm 25 dòng, không sửa hay xoá dòng nào**, hai commit riêng: (1) `keep_footer` — 15 dòng (một dòng gọi sau bước tự co giãn chiều cao hàng, hàm `keepFooter` kèm chú thích); (2) `copy_page_total` — 10 dòng (sau bước nhân liên) |
| Lý do | Phiếu xuất kho từ 16 dòng hàng: ngắt trang tự động có thể để trang cuối chỉ còn chữ ký hoặc tên người lập. Mẫu in tự nó không làm được việc "giữ một nhóm hàng cùng trang"; bộ in là nơi duy nhất biết số dòng sau khi điền dữ liệu (quyết định 01/12/2026) |
| Lý do (2) | Chân trang "Trang x/y" tính riêng từng liên: mã `&N` của Excel / Aspose là tổng số trang cả tệp (phiếu 17 dòng in "/6"); không có mã nào cho số trang của một sheet, và các liên do bộ in nhân bản sau khi điền dữ liệu nên mẫu in không tự làm được |
| Cách bật | Tuỳ chọn khai trong mẫu in, **mặc định tắt** — mẫu không có khoá chạy y như cũ: `read_options.keep_footer = {lines: ô dòng hàng đầu tiên, last_row: hàng cuối của khối cuối phiếu, min_lines: 3}`; `read_options.copy_page_total = true` |
| Mẫu đang bật | Phiếu xuất kho mặc định: cả hai; tờ khai gửi hàng mặc định: `copy_page_total` (`print-templates/*.js` `READ_OPTIONS`, `install()` ghi vào `res_printable.read_options`) |
| Hành vi khi bật | (1) Sau khi điền dữ liệu, lấy vị trí ngắt trang Aspose tính; nếu một điểm ngắt rơi vào khối "3 dòng hàng cuối → dòng Tổng → khối cuối phiếu" thì đặt ngắt trang tay ngay trước 3 dòng hàng cuối. (2) Sau khi nhân liên, thay `&N` trong chân trang mỗi sheet bằng số trang của chính sheet đó. Không đổi chiều cao, nội dung hay tỉ lệ in |
| Chứng minh không đổi khi tắt | Mỗi lần sửa, cùng dữ liệu, bộ in trước lần sửa và bộ in mới với `read_options` rỗng: phiếu xuất kho 17 và 40 dòng, tờ khai gửi hàng — số trang và chữ từng trang (`pdftotext`, kể cả chân trang "Trang 1/6") giống hệt. Kiểm thử tự động: mẫu không bật tuỳ chọn không có ngắt tay, 17 dòng vẫn để khối chữ ký bị cắt sang trang sau, chân trang giữ nguyên `&N` |
| Kiểm thử khi bật | In thật trong vùng chứa 16, 17, 20, 33, 40 dòng: mỗi liên, trang chứa khối cuối phiếu có dòng Tổng và ≥ 3 dòng hàng; số trang PDF khớp vùng trang; chân trang mỗi liên ghi đúng số trang của liên ("Trang x/2" với 17 dòng, "Trang 1/1" với tờ khai) |
| Đưa ngược về Lilog gốc | Thay đổi độc lập, chỉ thêm; có thể gửi PR cho `upstream` nếu Lilog muốn dùng |

### A.7. Câu hỏi cho đội quản trị Lilog

**Trên Lilog BTCOM chính thức, vận đơn (`tp.order`) có bắt buộc số điện thoại người nhận (`receiver_phone`) không?**

- **Bộ giả lập:** bản Lilog dùng để thử ở máy đánh dấu `receiver_phone` là bắt buộc, nên không lưu được vận đơn thiếu số điện thoại.
- **Tài liệu yêu cầu** (mục 2.5) lại ghi "Số điện thoại để trống vẫn tạo được lệnh".

Câu trả lời quyết định hai việc:
- **Ai báo lỗi thiếu số điện thoại:** kiểm tra của gói 2.0.0, hay Lilog từ chối trước khi tới kiểm tra đó.
- **Nguồn của "0000000000":** nếu Lilog chính thức bắt buộc ô này, nhiều khả năng người dùng gõ "0000000000" để vượt qua. Khi đó cần
  nhắc BTCOM không làm vậy nữa, và dữ liệu cũ dạng này sẽ bị chặn khi bật `integ.xeca.block_invalid_drop`.
