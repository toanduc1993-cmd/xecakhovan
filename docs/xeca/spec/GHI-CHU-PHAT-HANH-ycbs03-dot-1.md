# Ghi chú phát hành – YCBS-03 đợt 1 (máy chủ XECA Kho vận)

| Mục | Nội dung |
|---|---|
| Gửi | Đội triển khai XECA Kho vận; Đối soát; Ban sản phẩm |
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2; quyết định Ban sản phẩm ngày 01/12/2026 về cách tính bảng kê |
| Kho mã | `xecakhovan`, nhánh `feature/ycbs03-goi-b-bang-ke-thang` |
| Nội dung | Gói B – Bảng kê tháng (YC3-09). Gói A sẽ bổ sung vào tệp này |
| Đặc tả chi tiết | `docs/xeca/spec/SPEC-ycbs03-goi-B-bang-ke-thang.md` |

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

*(Bổ sung sau.)*
