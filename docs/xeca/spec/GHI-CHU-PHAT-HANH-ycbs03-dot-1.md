# Ghi chú phát hành – YCBS-03 đợt 1 (máy chủ XECA Kho vận)

| Mục | Nội dung |
|---|---|
| Gửi | Đội triển khai XECA Kho vận; Đối soát; Ban sản phẩm; Đội quản trị Lilog (câu hỏi ở mục A.7; việc kiểm trên Lilog thử ở mục H.9; lệnh xuất bản kê ở mục G) |
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2; quyết định Ban sản phẩm ngày 01/12/2026 về cách tính bảng kê |
| Kho mã | Nhánh tích hợp `dot-1/ycbs03` ở cả hai kho. `xecakhovan`: nhánh `feature/ycbs03-goi-b-bang-ke-thang` (Gói B), `feature/ycbs03-goi-a-phieu-in` (Gói A), `feature/ycbs03-goi-h-cho-xac-nhan` (Gói H, phương án A, sửa lỗi có sẵn, tài liệu Gói A bổ sung và Gói I mục 4), `feature/ycbs03-goi-j-bao-thieu` (Gói J), `fix/ycbs03-quyen-quan-tri-ho-tro` (lỗi phân quyền có sẵn, mục Q). `integ-XECA` (gói `@liberico-ai/integ-xeca` 2.0.0): nhánh `feature/ycbs03-goi-a-nguoi-nhan` (Gói A), `feature/ycbs03-goi-h-cho-xac-nhan` (Gói H, phương án A, sửa lỗi có sẵn, Gói A bổ sung, Gói I mục 4), `feature/ycbs03-goi-g-ban-ke` (Gói G việc 5), `feature/ycbs03-goi-j-bao-thieu` (Gói J) |
| Nội dung | Gói B – Bảng kê tháng (YC3-09); Gói A – Phiếu xuất kho, tờ khai, người nhận tại bưu điện (YC3-07); Gói H – Vận đơn chờ đối tác xác nhận, xuất kho chặng 1 sau khi tài xế XECA nhận việc (YC3-01); Gói I mục 4 – xem chi tiết đơn hàng (YC3-05, kéo lên đợt 1); Gói G việc 5 – lệnh xuất hai bản kê; Gói J – tài xế báo thiếu ở bước 7 (YC3-10, nghiệm thu 01/12/2026); sửa lỗi phân quyền có sẵn của vai trò Quản trị và Hỗ trợ (mục Q) |
| Đặc tả chi tiết | `docs/xeca/spec/SPEC-ycbs03-goi-B-bang-ke-thang.md`, `docs/xeca/spec/SPEC-ycbs03-goi-A-phieu-in-nguoi-nhan.md`, `docs/xeca/spec/SPEC-ycbs03-goi-H-van-don-cho-xac-nhan.md`, `docs/xeca/spec/SPEC-ycbs03-goi-J-bao-thieu-buoc-7.md` |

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
2. **Vai trò:** khởi động lại xong, vai trò "XECA - Vận hành đối tác" có quyền "Xác nhận bảng kê XECA – đối tác" (`kv_statement_partner`). "XECA - Quản trị" và "XECA - Hỗ trợ" **không** có quyền này (kiểm theo mục Q.6).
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
   - **Chạy (Q1) ở mục Q.3** để chắc không vai trò nào khác còn `kv_statement_partner`. "XECA - Quản trị" và "XECA - Hỗ trợ" không có quyền này: bản đợt 1 đã gỡ (mục Q) và ảnh cũ không thêm lại.
   - Vai trò tự tạo có `kv_statement_partner`: gỡ nếu không thuộc nhóm đối tác (cùng lý do: mã cũ không lọc theo đối tác).
   - Ảnh cũ thêm lại `kv_price_partner` cho Hỗ trợ ở mỗi lần khởi động (lỗi có sẵn): xử lý theo mục Q.7.
   - Gỡ xong, buộc các tài khoản liên quan đăng nhập lại (mục Q.5), vì quyền lưu trong phiên đăng nhập.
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

## Q. Lỗi phân quyền có sẵn – vai trò Quản trị và Hỗ trợ (sửa trong đợt 1)

Nhánh `fix/ycbs03-quyen-quan-tri-ho-tro` (kho `xecakhovan`), commit `6e711a50`, gộp vào `dot-1/ycbs03` ở `6b10b927`. Đặc tả: `SPEC-xeca-khovan-v1.md` §8b.5.

### Q.1. Lỗi là gì

- **Cơ chế:** mỗi lần khởi động, XECA "chuyển quyền cũ" rồi "bổ sung vai trò mặc định". Bước chuyển coi `kv_manage` là quyền cũ chưa chuyển
  mỗi khi vai trò không có quyền thao tác bước nào. Quản trị và Hỗ trợ theo thiết kế (quyết định D06) đúng là có `kv_manage` mà không có quyền bước.
  Vì vậy lần khởi động nào chúng cũng bị thêm cả bộ quyền Vận hành XECA và Vận hành đối tác. Bước sau chỉ gỡ quyền bước; các quyền khác ở lại.
- **Có từ trước đợt 1** (từ quyền theo bước, ADR XK-0009, và vai trò Hỗ trợ, YCBS-01): Hỗ trợ thừa `kv_price_partner` (xem đơn giá XECA → đối tác).
- **Đợt 1 làm rộng thêm:** Gói B (YC3-09) thêm `kv_statement_partner` vào bộ Vận hành đối tác, nên cả Quản trị và Hỗ trợ thừa thêm
  `kv_statement_partner` (xác nhận bảng kê XECA – đối tác).
- **Hậu quả:**
  - tài khoản Quản trị / Hỗ trợ được gán kho trung chuyển sẽ xem, xác nhận và khiếu nại được bảng kê của đối tác sở hữu kho đó;
  - Hỗ trợ xem được đơn giá XECA trả đối tác;
  - trong khoảng vài phần nghìn giây mỗi lần khởi động, hai vai trò có đủ quyền bước trong cơ sở dữ liệu, lúc máy chủ đã nhận yêu cầu.
    Phiên đăng nhập tạo đúng lúc đó giữ quyền bước tới khi đăng xuất. Khả năng rất thấp.
- **Vai trò tự tạo chỉ có `kv_manage`** (ví dụ "quản trị cấu hình kho"): cũng bị thêm toàn bộ quyền bước, và không có bước nào gỡ.

### Q.2. Bản sửa làm gì

1. Chuyển quyền cũ và bổ sung vai trò mặc định chạy trong **một giao dịch**, có khoá chống hai bản sao máy chủ cùng chạy
   (bản chính thức chạy 2 bản sao). Không còn lúc nào vai trò mang quyền trung gian.
2. **`kv_manage` chỉ chuyển một lần cho mỗi cơ sở dữ liệu.** Lần đầu chạy bản mới, hệ thống ghi thiết lập đánh dấu
   `xeca-khovan.roles.manage_migrated` (giá trị là giờ ghi). Từ đó `kv_manage` không còn bị coi là quyền cũ.
   Quản trị và Hỗ trợ không bao giờ bị nở `kv_manage`. Các quyền cũ thật (`kv_ops_xeca`, `kv_ops_3pl`…) vẫn chuyển như trước.
3. **Lần đầu đó, mã tự gỡ đúng ba quyền thừa**, ghi nhật ký mức cảnh báo
   "gỡ quyền thừa do lỗi chuyển kv_manage lặp lại mỗi lần khởi động (chạy một lần)":
   - `kv_statement_partner` khỏi "XECA - Quản trị";
   - `kv_price_partner` và `kv_statement_partner` khỏi "XECA - Hỗ trợ".

   Sau lần đó, quyền người vận hành tự thêm được giữ, kể cả khi trùng ba quyền trên.
4. **Không tự gỡ quyền bước của vai trò tự tạo** (không phân biệt được với quyền người vận hành tự thêm): đội triển khai rà tay, mục Q.4.

Không xoá thiết lập đánh dấu. Xoá thì lần khởi động sau sẽ chuyển `kv_manage` và dọn quyền thừa lại (chỉ dùng khi quay lui, mục Q.7).

### Q.3. Trước phát hành: chạy truy vấn chỉ đọc, lưu kết quả

Chạy trên cơ sở dữ liệu XECA của môi trường sắp phát hành. Cả khối nằm trong giao dịch chỉ đọc: PostgreSQL từ chối mọi lệnh ghi.

```sql
BEGIN READ ONLY;

-- (Q1) Quyền của Quản trị, Hỗ trợ và mọi vai trò tự tạo có kv_manage; quyền thừa so với thiết kế
WITH thiet_ke(name, cho_phep) AS (VALUES
    ('XECA - Quản trị', ARRAY['kv_view','kv_view_all','kv_manage','kv_price_btcom','kv_price_partner','kv_tariff_manage','kv_calendar_manage','kv_support']),
    ('XECA - Hỗ trợ',   ARRAY['kv_view','kv_view_all','kv_manage','kv_support'])),
mac_dinh(name) AS (VALUES ('XECA - Vận hành XECA'), ('XECA - Vận hành đối tác'), ('XECA - Tài xế XECA'), ('XECA - Tài xế đối tác'),
    ('XECA - Lilog BTCOM'), ('XECA - Vận hành BTCOM'), ('XECA - BTCOM xem'), ('XECA - Đối soát'), ('XECA - Hỗ trợ'),
    ('XECA - Đối tác xem'), ('XECA - Quản trị')),
r AS (
    SELECT ro.id, ro.name, ro.updated_at, array_remove(string_to_array(replace(COALESCE(ro.granted, ''), ' ', ''), ','), '') AS g
      FROM role ro
     WHERE ro.name IN (SELECT name FROM thiet_ke)
        OR (ro.name NOT IN (SELECT name FROM mac_dinh)
            AND ',' || replace(COALESCE(ro.granted, ''), ' ', '') || ',' LIKE '%,kv_manage,%'))
SELECT r.id, r.name AS vai_tro,
       CASE WHEN t.name IS NULL THEN 'tự tạo' ELSE 'mặc định' END AS loai,
       CASE WHEN t.name IS NULL THEN '(rà tay)'
            ELSE COALESCE(array_to_string(ARRAY(SELECT x FROM unnest(r.g) x WHERE x LIKE 'kv\_%' AND x <> ALL (t.cho_phep) ORDER BY x), ','), '') END AS thua_so_voi_thiet_ke,
       array_to_string(ARRAY(SELECT x FROM unnest(r.g) x WHERE x ~ '^kv_b[0-9]{2}_' ORDER BY x), ',') AS quyen_buoc,
       array_to_string(ARRAY(SELECT x FROM unnest(r.g) x WHERE x IN ('kv_statement_partner', 'kv_statement_btcom', 'kv_billing', 'kv_price_partner', 'kv_price_btcom') ORDER BY x), ',') AS quyen_bang_ke_gia,
       array_to_string(r.g, ',') AS quyen_hien_co,
       r.updated_at
  FROM r LEFT JOIN thiet_ke t ON t.name = r.name
 ORDER BY loai, r.name;

-- (Q2) Tài khoản đang giữ các vai trò trên và kho trung chuyển được gán
SELECT ro.name AS vai_tro, a.id AS id_tai_khoan, a.username, a.active,
       COALESCE((SELECT string_agg(h.code || ' (' || COALESCE(NULLIF(h.partner, ''), 'chưa có đối tác') || ')', ', ' ORDER BY h.code)
                   FROM kv_hub_user hu JOIN kv_hub h ON h.id = hu.hub WHERE hu.party = a.party_id), '') AS kho_trung_chuyen_duoc_gan
  FROM role ro
  JOIN account_role ar ON ar.role_id = ro.id
  JOIN account a ON a.id = ar.user_id
 WHERE ro.name IN ('XECA - Quản trị', 'XECA - Hỗ trợ')
    OR (ro.name NOT IN ('XECA - Vận hành XECA', 'XECA - Vận hành đối tác', 'XECA - Tài xế XECA', 'XECA - Tài xế đối tác',
            'XECA - Lilog BTCOM', 'XECA - Vận hành BTCOM', 'XECA - BTCOM xem', 'XECA - Đối soát', 'XECA - Đối tác xem')
        AND ',' || replace(COALESCE(ro.granted, ''), ' ', '') || ',' LIKE '%,kv_manage,%')
 ORDER BY 1, 3;

-- (Q3) Dấu "đã chuyển kv_manage": trước phát hành không có dòng; sau phát hành có một dòng
SELECT id, _value AS ghi_luc FROM res_setting WHERE id = 'xeca-khovan.roles.manage_migrated';

ROLLBACK;
```

**Kết quả mong đợi trước phát hành** (đã chạy thử trên cơ sở dữ liệu thử của nhóm phát triển, khớp):

| Truy vấn | Mong đợi |
|---|---|
| (Q1) "XECA - Hỗ trợ" | cột `thua_so_voi_thiet_ke` = `kv_price_partner,kv_statement_partner` (môi trường chưa có đợt 1: chỉ `kv_price_partner`); cột `quyen_buoc` rỗng |
| (Q1) "XECA - Quản trị" | `thua_so_voi_thiet_ke` = `kv_statement_partner` (môi trường chưa có đợt 1: rỗng); `quyen_buoc` rỗng |
| (Q1) vai trò "tự tạo" | Nếu có: xem mục Q.4 |
| (Q2) | Danh sách tài khoản cần buộc đăng nhập lại (mục Q.5). Tài khoản có cột `kho_trung_chuyen_duoc_gan` khác rỗng: **báo Đối soát**. Người đó có thể đã xác nhận / khiếu nại bảng kê đối tác bằng quyền thừa; Đối soát kiểm lịch sử phản hồi bảng kê của người đó |
| (Q3) | Không có dòng |

Có vai trò Quản trị / Hỗ trợ mà `quyen_buoc` khác rỗng: **dừng, báo nhóm phát triển** (khác cơ chế đã biết).

### Q.4. Vai trò tự tạo có `kv_manage`: rà và gỡ tay

Mã **không tự gỡ** quyền của vai trò tự tạo, vì không phân biệt được quyền do lỗi thêm với quyền người vận hành cố ý cấp.
Với mỗi dòng `loai = 'tự tạo'` của (Q1):

1. Hỏi người phụ trách vai trò đó (người tạo, hoặc trưởng nhóm của các tài khoản ở (Q2)) vai trò dùng để làm gì.
2. Đối chiếu cột `quyen_buoc` và `quyen_bang_ke_gia` với việc đó:
   - vai trò chỉ để quản trị cấu hình (kho trung chuyển, hộp thư đi, thiết bị): không cần quyền bước, quyền bảng kê, quyền giá;
   - vai trò vận hành thật: giữ quyền bước của nhóm tương ứng (XECA hoặc đối tác) theo bảng §8b.4 của đặc tả.
3. Gỡ quyền không cần trên màn hình **Hệ thống → Vai trò** của XECA. Ghi lại: tên vai trò, quyền đã gỡ, người duyệt.
4. Buộc tài khoản của vai trò đó đăng nhập lại (mục Q.5).

Sau phát hành, quyền đã gỡ **không bị thêm lại** ở lần khởi động sau. Đây là điều cũ không bảo đảm: trước bản sửa, vai trò chỉ có `kv_manage`
bị bớt hết quyền bước thì lần khởi động sau được thêm lại toàn bộ.

### Q.5. Sau phát hành: buộc tài khoản Quản trị và Hỗ trợ đăng nhập lại

Quyền được lưu trong phiên đăng nhập web (Redis, khoá `sess:*`). Phiên chỉ tính lại quyền khi bộ quyền của hệ thống đổi.
Bản sửa không thêm quyền mới nên **phiên cũ giữ nguyên quyền thừa** cho tới khi đăng xuất. Phải xoá phiên của các tài khoản ở (Q2).

```bash
export CTX=gke_xeca-prd-21092023_asia-southeast1-a_xeca-prd-gke NS=xeca-khovan
IDS="..."   # cột id_tai_khoan của (Q2), cách nhau bằng dấu cách
cat > /tmp/phien.sh <<'EOF'
export REDISCLI_AUTH="$REDIS_PASSWORD"
for k in $(redis-cli --scan --pattern 'sess:*'); do
  v=$(redis-cli get "$k")
  for id in "$@"; do
    case "$v" in *"\"passport\":{\"user\":$id}"*)
      if [ "${XOA:-0}" = 1 ]; then echo "xoá $k (tài khoản $id): $(redis-cli del "$k")"; else echo "$k tài khoản $id"; fi;;
    esac
  done
done
EOF
# 1. Xem trước (chỉ đọc): danh sách phiên của các tài khoản đó
kubectl --context $CTX -n $NS exec -i redis-0 -- sh -s -- $IDS < /tmp/phien.sh
# 2. Xoá đúng các phiên đó
kubectl --context $CTX -n $NS exec -i redis-0 -- env XOA=1 sh -s -- $IDS < /tmp/phien.sh
```

- Chạy **sau khi** cả hai bản sao máy chủ đã chạy bản mới (rollout xong), để phiên tạo lại mang quyền đã dọn.
- Chỉ xoá phiên web của đúng các tài khoản đó; tài khoản khác và hàng đợi việc nền không bị ảnh hưởng. Người dùng chỉ phải đăng nhập lại.
- Đã thử phần xem trước trên Redis của bản thử: đúng phiên của đúng tài khoản.

### Q.6. Kiểm sau phát hành

1. **Nhật ký lần khởi động đầu:** đúng một cảnh báo "gỡ quyền thừa…" cho mỗi vai trò có quyền thừa ở (Q1), liệt kê đúng quyền đã gỡ
   (mỗi bản sao máy chủ chạy lần lượt; bản sao thứ hai không gỡ gì).
2. **Chạy lại (Q1)–(Q3):**
   - Quản trị và Hỗ trợ: `thua_so_voi_thiet_ke` rỗng, `quyen_buoc` rỗng;
   - Hỗ trợ không còn `kv_price_partner`, `kv_statement_partner`; Quản trị không còn `kv_statement_partner` (vẫn có `kv_price_partner`, đúng thiết kế);
   - (Q3) có một dòng.
3. **Khởi động lại lần hai:** `kubectl --context $CTX -n $NS rollout restart deploy/xeca-khovan`, chờ xong. Chạy lại (Q1):
   quyền không đổi, cột `updated_at` của hai vai trò **giữ nguyên** giá trị sau bước 2.
   Nhật ký lần này không có dòng "chuyển quyền cũ sang quyền theo bước", "role mặc định" hay "gỡ quyền thừa" cho Quản trị / Hỗ trợ.
4. Đăng nhập lại một tài khoản Hỗ trợ: danh sách bảng kê đối tác rỗng, không xem được đơn giá XECA → đối tác.

### Q.7. Quay lui

- Ảnh cũ mang lại lỗi có sẵn: mỗi lần khởi động nó thêm lại `kv_price_partner` cho Hỗ trợ (ảnh cũ không có `kv_statement_partner`
  trong bộ Vận hành đối tác nên không thêm lại quyền này).
- Vì vậy, sau khi quay lui, **xoá thiết lập đánh dấu** để lần phát hành lại dọn lần nữa (ảnh cũ không đọc dòng này; thao tác ghi, cần người duyệt):
  ```sql
  DELETE FROM res_setting WHERE id = 'xeca-khovan.roles.manage_migrated';
  ```
- Khi phát hành lại: làm lại mục Q.5 và Q.6.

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

---

## Gói H – Vận đơn chờ đối tác xác nhận; xuất kho chặng 1 sau khi tài xế XECA nhận việc (YC3-01)

Nhánh `feature/ycbs03-goi-h-cho-xac-nhan` ở cả hai kho mã, đã gộp vào `dot-1/ycbs03`. Người dùng thử nghiệm thu trên bộ giả lập ngày
01/12/2026. Chi tiết: đặc tả Gói H mục 8–12.

### H.1. Thay đổi người dùng sẽ thấy

**Trên Lilog (gói `integ-xeca` 2.0.0, màn Vận chuyển → XECA → Vận đơn gửi XECA):**
- Bốn thẻ có số đếm: Chờ đối tác xác nhận / Đối tác từ chối / Đã xác nhận (mặc định) / Chưa gửi / đã huỷ. Tên trạng thái tiếng Việt như XECA.
- Đơn bị đối tác từ chối có ba nút: Huỷ, Sửa và gửi lại, Gửi lại không sửa (bắt buộc lý do).
- "Xuất kho XECA", "In tờ khai" chỉ có ở đơn đối tác đã xác nhận.
- Khi bật `integ.xeca.require_driver_accepted`: chặng 1 chỉ có nút "Xuất kho XECA" sau khi tài xế XECA nhận việc (bước 6); trước đó hiện
  "Chờ tài xế XECA nhận việc", máy chủ cũng từ chối, tồn kho không đổi.
- Lilog đã xuất kho mà XECA chưa nhận báo: dòng vận đơn hiện "Đã xuất kho trên Lilog, XECA chưa nhận báo xuất kho", lý do, nút "Gửi lại
  báo xuất kho" (quyền «XECA - Xuất kho, in tờ khai»). Khi tài xế XECA nhận việc, Lilog tự gửi lại (mục H.8).
- Nút "Gửi lại" chỉ có khi lần gửi gần nhất bị lỗi; không có ở đơn đối tác đã xác nhận (trước đây bấm sẽ đưa đơn XECA về "Chờ đối tác xác
  nhận" và gỡ tài xế).

**Trên XECA Kho vận:**
- Tin Telegram khi đối tác từ chối gửi thêm nhóm BTCOM, kèm mã vận đơn Lilog, mã yêu cầu, lý do; nhắc mỗi ngày đơn bị từ chối chưa xử lý.
- Khi bật `xeca-khovan.lilog.driver_events`: tài xế XECA nhận việc (bước 6) thì báo sang Lilog.
- Lilog trả "không có vận đơn" (404), sự kiện sai dạng (400) hoặc 410: XECA dừng gửi ngay (`dead`) và báo nhóm vận hành XECA, không gửi
  lại suốt 24 giờ như trước. **Không có thiết lập — có hiệu lực ngay khi phát hành XECA Kho vận**, kể cả lúc Lilog còn gói 1.0.0 (gói
  1.0.0 cũng trả 400 cho sự kiện sai dạng, 404 cho vận đơn chưa gửi sang XECA). Lỗi 409, 422, lỗi mạng, 5xx vẫn gửi lại 24 giờ.

### H.2. Thiết lập mới

| Thiết lập | Hệ thống | Mặc định | Ý nghĩa |
|---|---|---|---|
| `xeca-khovan.lilog.driver_events` | XECA Kho vận | `false` | `true` = gửi `transport_request.driver_accepted` / `driver_released` sang Lilog |
| `integ.xeca.require_driver_accepted` | Lilog | `false` | `true` = chặng 1 chỉ xuất kho khi tài xế XECA đã nhận việc |

### H.3. Trình tự bắt buộc

Làm **đúng thứ tự**; Gói H đi cùng Gói A (XECA Kho vận trước, gói sau — mục A.3).

| Bước | Ai | Việc | Đạt khi |
|---|---|---|---|
| 1 | Triển khai XECA | Phát hành XECA Kho vận đợt 1. Thiết lập `xeca-khovan.lilog.driver_events` tự tạo, để `false` | Trang Cài đặt có thiết lập, giá trị `false` |
| 2 | Quản trị Lilog | Phát hành gói `integ-xeca` 2.0.0, chạy migration `1796113476493_integ-xeca-ycbs03-goi-h` (thêm cột, và chép lỗi báo xuất kho cũ sang cột lý do lệch kho — mục H.8). Thiết lập `integ.xeca.require_driver_accepted` tự tạo, để `false` | `xeca_link` có cột `driver_accepted_at`, `ship_report_error`; màn "Vận đơn gửi XECA" có bốn thẻ; đơn lệch kho có sẵn hiện cảnh báo (truy vấn H.5 (a)) |
| 3 | Triển khai XECA | Đặt `xeca-khovan.lilog.driver_events = true`. Chạy lệnh gửi bù (dưới bảng) — chạy thử trước, rồi `--apply --yes` | Lệnh báo số đơn gửi bù; sau 2–3 phút không có dòng `kv_outbox` `dead` loại `transport_request.driver_accepted` |
| 4 | Quản trị Lilog + Vận hành XECA | Kiểm Lilog nhận được: với từng đơn chặng 1 đang "Tài xế XECA đã nhận việc" trên XECA (truy vấn H.4, bỏ điều kiện `shipped_report_no`), dòng vận đơn trên Lilog có *Tài xế XECA nhận việc <giờ>*; lịch sử vận đơn có "XECA: Tài xế XECA đã nhận việc" | Đủ mọi đơn. Thiếu đơn nào thì chạy lại lệnh gửi bù rồi kiểm lại, **chưa làm bước 5** |
| 5 | Quản trị Lilog | Đặt `integ.xeca.require_driver_accepted = true` | Đơn chặng 1 chưa tới bước 6 hiện "Chờ tài xế XECA nhận việc" thay cho nút |

Lệnh gửi bù (trên XECA Kho vận, từ thư mục gốc ứng dụng; môi trường chính thức qua `deploy/gcp/setup-job.sh '<lệnh>'`):

```bash
node modules/xeca-khovan/scripts/ycbs03-send-driver-accepted.js                 # chạy thử: liệt kê, không ghi
node modules/xeca-khovan/scripts/ycbs03-send-driver-accepted.js --apply --yes   # ghi (cơ sở dữ liệu không phải *_test)
```

**Không đảo bước 2 và 3.** Gói 1.0.0 trả 400 "loại sự kiện lạ" cho sự kiện mới; XECA đánh dấu `dead` ngay và **các sự kiện sau của
cùng yêu cầu bị giữ lại** (gửi tuần tự — kể cả sự kiện nhận hàng ở bước 7). Nếu lỡ:
1. đặt lại `xeca-khovan.lilog.driver_events = false`;
2. phát hành gói 2.0.0 trên Lilog;
3. trên cơ sở dữ liệu XECA, đưa các dòng `dead` của yêu cầu bị ảnh hưởng về `pending` (chưa có nút trên giao diện); bộ quét gửi lại
   trong khoảng 2 phút, theo đúng thứ tự:
   ```sql
   -- xem trước
   SELECT r.code, o.seq, o.event_type, o.last_error FROM kv_outbox o JOIN kv_request r ON r.id = o.request
   WHERE o.status = 'dead' AND o.event_type IN ('transport_request.driver_accepted', 'transport_request.driver_released') ORDER BY r.code, o.seq;
   -- gửi lại mọi dòng dead của các yêu cầu đó
   UPDATE kv_outbox SET status = 'pending', attempts = 0, updated_at = NOW() WHERE status = 'dead' AND request IN (
     SELECT request FROM kv_outbox WHERE status = 'dead' AND event_type IN ('transport_request.driver_accepted', 'transport_request.driver_released'));
   ```
4. làm tiếp từ bước 3 của bảng.

### H.4. Vận đơn chặng 1 đang chạy tại thời điểm bật

| Tình trạng đơn lúc bật | Việc phải làm |
|---|---|
| Chưa tới bước 6 (chờ xác nhận … đã phân công tài xế XECA) | Không làm gì. Tài xế nhận việc thì sự kiện tự gửi |
| Đang ở bước 6, Lilog chưa xuất kho | Lệnh gửi bù (bước 3 của bảng H.3) gửi sự kiện. Đơn nào bị sót — sau khi bật thiết lập Lilog (bước 5 của bảng H.3) vẫn hiện "Chờ tài xế XECA nhận việc" dù XECA đã ở "Tài xế XECA đã nhận việc": chạy lại lệnh gửi bù, không gửi trùng |
| Lilog đã xuất kho, XECA đã từ chối báo (xuất trước bước 6) | Migration chép lỗi "BÁO XUẤT KHO: …" sang cảnh báo lệch kho, dòng hiện cảnh báo ngay (mục H.8). Khi tài xế nhận việc — hoặc khi lệnh gửi bù gửi sự kiện cho đơn đã ở bước 6 — Lilog tự gửi lại báo xuất kho (mục H.8). Còn cảnh báo thì thủ kho bấm "Gửi lại báo xuất kho" |
| Trong khoảng giữa bước 3 và bước 5 của bảng H.3, thủ kho xuất kho trước bước 6 (Lilog chưa chặn) | Như dòng trên: cảnh báo lệch kho, tự gửi lại khi tài xế nhận việc |
| Đã nhận hàng (bước 7 trở đi) | Không ảnh hưởng |

Kiểm trước bước 5 của bảng H.3 (truy vấn chỉ đọc trên XECA) — đơn chặng 1 ở bước 6 mà XECA chưa nhận báo xuất kho; chính là danh
sách lệnh gửi bù chọn. `source_id` là số vận đơn Lilog (`tp_order`), dùng để đối chiếu ở bước 4:
```sql
SELECT code, source_id, status, shipped_report_no FROM kv_request
WHERE leg = 1 AND status = 'hn_accepted' AND COALESCE(shipped_report_no, 0) = 0 ORDER BY created_at;
```

### H.5. Kiểm sau phát hành

- (a) Lệch kho có sẵn (truy vấn chỉ đọc trên Lilog, sau migration):
  `SELECT tp_order, xeca_code, ship_report_error FROM xeca_link WHERE ship_report_error IS NOT NULL;` — mỗi dòng là một đơn Lilog đã
  xuất kho mà XECA chưa nhận báo; màn hình hiện cảnh báo ở đúng các đơn này.
- Một đơn chặng 1 mới: trước bước 6 không có nút "Xuất kho XECA"; tài xế XECA nhận việc trên ứng dụng → sau ít giây có nút; xuất kho,
  in tờ khai được.
- Lịch sử vận đơn Lilog có "XECA: Tài xế XECA đã nhận việc — thủ kho xuất kho được".
- XECA: `SELECT event_type, status, count(*) FROM kv_outbox WHERE status = 'dead' GROUP BY 1, 2;` — không có dòng mới loại
  `transport_request.driver_accepted`.

### H.6. Cách quay lui

Luôn làm **bước 1 trước bước 2**: tắt gửi sự kiện trước mà Lilog còn chặn thì đơn chặng 1 mới sẽ chờ tài xế mãi.

1. Đặt `integ.xeca.require_driver_accepted = false` (Lilog) — thủ kho làm như trước, có dòng nhắc.
2. Đặt `xeca-khovan.lilog.driver_events = false` (XECA) — không gửi sự kiện mới.
3. Nếu phải quay lui gói về 1.0.0: làm bước 1, 2 trước, rồi chờ hết dòng `kv_outbox` `pending` loại `transport_request.driver_accepted`
   / `driver_released` trên XECA (gói 1.0.0 trả 400 cho hai loại này: dòng `dead` và chặn các sự kiện sau của cùng yêu cầu). Các cột mới
   của `xeca_link` để lại, không ảnh hưởng gói cũ.
4. Nếu phải quay lui XECA Kho vận về ảnh trước: làm bước 1 trước (ảnh cũ không gửi sự kiện tài xế nhận việc). Ảnh cũ gửi lại lỗi
   400 / 404 trong 24 giờ như trước.

### H.7. Dữ liệu thử cần dọn (chỉ môi trường thử)

8 sự kiện cũ trên XECA thử (`VD-2001` seq 1–5, `VD-3001`, `VD-9002`, `VD-APP`) là dữ liệu kiểm thử tích hợp cũ, bị gửi lại mãi vì Lilog
trả 500 cho mã vận đơn không phải số. Bản mới trả 404, XECA đánh dấu `dead`. Môi trường chính thức không có dữ liệu dạng này; nếu có
dòng `kv_outbox` `pending` của mã vận đơn không phải số thì xử lý như trên.

### H.8. Hai phần làm thêm ngoài quyết định 01/12/2026 lần 2 (đã duyệt cùng ngày)

1. **Migration chép lỗi báo xuất kho cũ sang cột lý do lệch kho.** Câu `UPDATE` duy nhất trong migration Gói H: đơn chặng 1 đã xuất kho
   (`shipped_report_no > 0`) có lỗi gần nhất bắt đầu bằng `BÁO XUẤT KHO:` thì chép lỗi đó sang `ship_report_error`. Nhờ vậy đơn đã lệch
   kho từ trước khi phát hành hiện cảnh báo ngay. Chạy lại không đổi gì thêm (chỉ chép khi cột còn trống). Giới hạn: đơn mà lỗi
   "BÁO XUẤT KHO" đã bị xoá khỏi `last_error` (Lilog nhận sự kiện khác của XECA sau đó) không có cảnh báo — vẫn được tự gửi lại theo
   phần 2.
2. **Lilog tự gửi lại báo xuất kho khi tài xế XECA nhận việc.** Nhận `transport_request.driver_accepted` cho đơn chặng 1 mà Lilog đã
   xuất kho thì gói xếp gửi lại lần báo xuất kho mới nhất. XECA chỉ nhận báo xuất kho ở bước 6 và lệnh gửi bù chỉ chọn đơn XECA chưa
   nhận báo, nên lúc này XECA chắc chắn chưa có báo; gửi trùng cũng không hại (XECA bỏ qua lần báo đã nhận). Không xuất thêm, tồn kho
   không đổi. Xếp gửi lỗi (vd hàng đợi không chạy) thì sự kiện vẫn xử lý xong, thủ kho bấm "Gửi lại báo xuất kho".

### H.9. Việc phải kiểm trên môi trường thử của Lilog thật (trước khi phát hành chính thức)

Bộ giả lập là bản sao mã Lilog có sẵn các phần Lilog đã sửa cho XECA, nên các mục dưới đây phải kiểm lại trên Lilog thử của đội quản
trị Lilog. Không làm trên Lilog chính thức.

| # | Kiểm | Đạt khi |
|---|---|---|
| 1 | Cài gói 2.0.0, chạy migration của gói | `xeca_link` có các cột `accepted_at`, `rejected_at`, `reject_reason`, `driver_accepted_at`, `ship_report_error` và index `xeca_link_xeca_status_index`; chạy lại migration không lỗi |
| 2 | Thiết lập tự tạo | Có `integ.xeca.require_driver_accepted` = `false`, `integ.xeca.invalid_values`, `integ.xeca.block_invalid_drop` = `false` |
| 3 | Quyền theo vai trò | Người có `integ_xeca_view` mở được trang; thiếu `integ_xeca_ship` thì không có nút xuất kho / in tờ khai mà có ghi chú; thiếu `integ_xeca_manage` thì không có nút "Gửi lại"; thiếu `integ_xeca_create` thì không có ba nút của đơn bị từ chối |
| 4 | Thủ kho kho tổng được gán kho tổng với vai trò có `wh_inv_ship` | Xuất kho XECA được; thiếu thì câu báo nêu đúng kho, tồn không đổi |
| 5 | "Huỷ" đơn bị từ chối (hàm có sẵn của Lilog: `tp.order.reset_status`, `cancel`, `wh.inventory.release`, `cancel`) | Phiếu do màn Tạo yêu cầu XECA tạo: lô được nhả, phiếu huỷ. Phiếu xuất kho có sẵn: lô được nhả, phiếu giữ nguyên chờ tạo lệnh mới |
| 6 | "Sửa và gửi lại", "Gửi lại không sửa" | Vận đơn về Nháp giữ lô / gửi lại kèm lý do; XECA đưa đơn về "Chờ đối tác xác nhận" |
| 7 | Cổng nhận sự kiện với mã vận đơn không có (gửi một sự kiện thử `source_id` = `VD-THU` bằng token của provider) | Trả 404 `UNKNOWN_ORDER`; bảng `xeca_event_inbox` không thêm dòng |
| 8 | Phương án A theo đúng H.3 trên một đơn chặng 1 thử | Chưa tới bước 6: "Chờ tài xế XECA nhận việc", máy chủ từ chối, tồn không đổi; sau bước 6: xuất kho, XECA nhận báo ngay, in tờ khai được |
| 9 | Lệch kho: tắt `integ.xeca.require_driver_accepted`, xuất kho trước bước 6 | Cảnh báo "Đã xuất kho trên Lilog, XECA chưa nhận báo xuất kho"; tài xế nhận việc thì tự gửi lại, cảnh báo mất |
| 10 | Chi tiết đơn hàng: bấm vào dòng vận đơn chặng 1 và chặng 2 | Đủ hàng hoá, khối lượng, tổng, lô / hạn dùng, điểm đến, người nhận |
| 11 | Nhập đè người nhận chặng 2 với khách hàng thiếu số điện thoại, `integ.xeca.block_invalid_drop = true` | Khối người nhận tô đỏ, con trỏ ở ô số điện thoại; nhập đè xong tạo được lệnh; danh mục khách hàng không đổi |
| 12 | Lệnh xuất hai bản kê (mục G) trên cơ sở dữ liệu Lilog thử | Hai tệp CSV mở được bằng Excel; số điện thoại giữ số 0 đầu |
| 13 | Câu hỏi A.7 (số điện thoại người nhận có bắt buộc không) | Đội quản trị Lilog trả lời |

### H.10. Kiểm tin Telegram sau khi ghép nhóm

Ba loại nhóm nhận tin:
- **nhóm vận hành XECA**: thiết lập `xeca-khovan.telegram.ops_group`;
- **nhóm của kho trung chuyển**: ghép trên màn Kho trung chuyển bằng nút "Ghép nhóm" (lệnh `/pair`);
- **nhóm BTCOM** (chủ hàng): ô "Nhóm Telegram chủ hàng" trên màn Cài đặt XECA (`kv_owner.telegram_chat`).

Sau khi ghép đủ, kiểm trên một đơn thử:

| Thao tác | Nhóm phải nhận | Nội dung phải có |
|---|---|---|
| Đối tác từ chối một đơn (chặng 1 hoặc 2) | XECA, kho trung chuyển của đơn, BTCOM | Mã yêu cầu XECA, **mã vận đơn Lilog**, **lý do từ chối** |
| Để một đơn ở "Đối tác từ chối" quá 02 ngày làm việc (hoặc chờ quy tắc nhắc chạy trên môi trường thử) | XECA, BTCOM — mỗi ngày làm việc một lần | Mã yêu cầu, mã vận đơn Lilog, lý do; tự dừng khi BTCOM huỷ hoặc gửi lại |
| Lilog trả 404 / 400 cho một sự kiện (vd gửi sự kiện của đơn đã xoá trên Lilog thử) | XECA | "Lilog BTCOM từ chối …, không gửi lại — xử lý tay" kèm mã lỗi Lilog trả |
| Tài xế XECA nhận việc | Không có tin mới (sự kiện chỉ gửi sang Lilog) | — |

Nhóm nào không nhận được: kiểm bot đã ở trong nhóm, chat_id đúng (nhóm nâng cấp lên supergroup thì chat_id đổi — màn Kho trung chuyển
báo "đã chuyển"), nhật ký máy chủ có dòng `kv notify: gửi Telegram lỗi`.

---

## Bổ sung sau bấm thử lần 2 (01/12/2026) — chỉ phía Lilog, cùng gói `integ-xeca` 2.0.0

Không có migration, không có thiết lập mới, không đổi dữ liệu trao đổi với XECA. Phát hành cùng gói 2.0.0 (mục A.3, H.3).

1. **Gói A — nhập đè người nhận chặng 2** (màn Tạo yêu cầu XECA): người nhận thiếu / sai thì khối "Người nhận tại bưu điện" tô nổi, hai ô
   nhập đè luôn hiện với nhãn "Nhập đè cho lệnh này (không sửa danh mục khách hàng)", tự cuộn tới khối và đưa con trỏ vào ô sai đầu
   tiên; câu lỗi nói cách xử lý và chỉ tới chỗ nhập. Kiểm sau phát hành: chọn một phiếu xuất kho có khách hàng thiếu số điện thoại khi
   `integ.xeca.block_invalid_drop = true`.
2. **Gói I mục 4 (YC3-05), kéo lên đợt 1 — chi tiết đơn hàng** (màn Vận đơn gửi XECA): bấm vào dòng vận đơn mở chi tiết chỉ đọc (hàng
   hoá, khối lượng, tổng, lô / hạn dùng đang giữ hoặc đã xuất, điểm đến, người nhận). Theo quyền xem hiện có. Số kiện chưa có (Gói C).

---

## G. Gói G việc 5 – lệnh xuất hai bản kê (chạy trên Lilog, chỉ đọc)

Mục đích: BTCOM sửa dữ liệu trước khi bật `integ.xeca.block_invalid_drop` (mục A.3 bước 4). Lệnh nằm trong gói `integ-xeca` 2.0.0
(nhánh `feature/ycbs03-goi-g-ban-ke`), đội quản trị Lilog chạy.

**Chạy** (từ thư mục gốc Lilog, config chọn như ứng dụng; chạy trên Lilog thử trước — mục H.9 số 12):

```bash
node node_modules/@liberico-ai/integ-xeca/scripts/xuat-ban-ke.js --out /tmp/ban-ke
node node_modules/@liberico-ai/integ-xeca/scripts/xuat-ban-ke.js --from 2026-09-01 --to 2026-12-31 --all --out /tmp/ban-ke
```

| Tham số | Ý nghĩa | Mặc định |
|---|---|---|
| `--out <thư mục>` | Nơi ghi hai tệp | Thư mục hiện tại |
| `--from`, `--to` (YYYY-MM-DD) | Khoảng ngày dự kiến của phiếu | 90 ngày trước tới 30 ngày sau |
| `--all` | Bản kê 1 lấy cả phiếu đã xuất / hoàn thành | Chỉ phiếu chưa xuất xong |
| `--config <thư mục / tệp>` | Config của Lilog | `./config` |

**Kết quả:**
- `ban-ke-diem-giao-sai-<ngày>.csv`: phiếu xuất từ kho trung chuyển có điểm giao thiếu / sai một trong bốn ô bắt buộc, kèm lỗi và chỗ sửa;
- `ban-ke-thieu-quy-cach-<ngày>.csv`: mặt hàng giao qua XECA thiếu quy cách đóng gói.

**An toàn:** chỉ có câu `SELECT`, chạy trong giao dịch `BEGIN READ ONLY` (PostgreSQL từ chối mọi lệnh ghi), tham số lạ bị từ chối.
Chạy được trên máy chủ Linux và máy Mac; không cần thư viện mới.

**Mở tệp CSV:**
- Tệp mã hoá UTF-8 có BOM, phân cách bằng dấu phẩy: nhấp đúp mở bằng Excel thì tiếng Việt hiển thị đúng.
- Dòng 1 là tên bản kê, dòng 2 là điều kiện lọc và giờ lập, dòng 4 là tiêu đề cột.
- Số điện thoại, mã toàn chữ số có số 0 đầu được ghi dạng `="0912345678"` để Excel không bỏ số 0. Ô bắt đầu bằng `=`, `+`, `-`, `@`
  cũng được ghi dạng này để dữ liệu không thành công thức.
- Nếu Excel dồn mọi cột vào một cột (máy đặt dấu phân cách danh sách là `;`): mở Excel → **Dữ liệu → Từ văn bản/CSV** → chọn tệp →
  Mã hoá **65001: Unicode (UTF-8)**, Dấu phân cách **Dấu phẩy** → Tải.
- Google Sheets, LibreOffice: mở trực tiếp, chọn UTF-8 và dấu phẩy nếu được hỏi.

---

## J. Gói J – Tài xế XECA báo thiếu ở bước 7 thì Lilog cập nhật (YC3-10) — nghiệm thu 01/12/2026

Nhánh `feature/ycbs03-goi-j-bao-thieu` ở cả hai kho: `xecakhovan` `46ab0f2c` (mã, kiểm thử), `d282e569` (tài liệu), gộp vào `dot-1/ycbs03` ở `5ff6d63e`; `integ-XECA` `fe8b02d`, gộp ở `e446010`. Đặc tả: `docs/xeca/spec/SPEC-ycbs03-goi-J-bao-thieu-buoc-7.md`.

### J.1. Thay đổi người dùng sẽ thấy
- **Tài xế XECA** (ứng dụng hiện tại, không cần bản mới): báo chênh lệch như cũ; đơn hiện "Đang chờ Lilog cập nhật số xuất kho", chưa nhận
  hàng được; Lilog cập nhật thì nhận thông báo "Số xuất kho đã cập nhật, chờ tờ khai mới"; thủ kho không đồng ý thì nhận "Thủ kho không đồng ý
  số báo thiếu — đếm lại với thủ kho".
- **Thủ kho kho tổng** (Lilog, đợt 1 chế độ `approve`): chuông báo; thẻ "Đã xác nhận" có số "N chờ duyệt nhập lại"; khung so sánh, ảnh, nút
  "Duyệt nhập lại", "Không đồng ý" (hướng dẫn sử dụng mục 5a).
- **Nhóm Telegram XECA, BTCOM:** tin "Tài xế XECA báo thiếu tại kho tổng — đã gửi Lilog"; "không có hàng nào — huỷ đơn"; "thủ kho không đồng
  ý"; cảnh báo một lần nếu sau 15 phút (`approve`) / 5 phút (`auto`) Lilog chưa cập nhật.

### J.2. Thiết lập mới
| Thiết lập | Hệ thống | Mặc định | Giá trị |
|---|---|---|---|
| `xeca-khovan.lilog.pickup_shortage_events` | XECA Kho vận | `off` | `off` / `approve` / `auto` — đặt **giống** thiết lập Lilog |
| `integ.xeca.pickup_shortage_mode` | Lilog | `off` | `off` / `approve` / `auto` |

**Nguyên tắc: thiết lập báo thiếu ở XECA (`xeca-khovan.lilog.pickup_shortage_events`) và ở Lilog (`integ.xeca.pickup_shortage_mode`)
luôn đặt CÙNG GIÁ TRỊ** (`off` / `approve` / `auto`). XECA dựa vào giá trị của mình để chọn mốc cảnh báo (15 phút khi `approve`, 5 phút khi
`auto`) và lời thông báo; Lilog dựa vào giá trị của mình để quyết định nhập lại. Hai bên lệch nhau thì cảnh báo sai mốc hoặc sai lời. Ngoại lệ
duy nhất: trong lúc bật theo J.3, XECA được bật trước Lilog một khoảng ngắn (bước 3 → 5).

Migration gói: `1796300000000_integ-xeca-ycbs03-goi-j` (cột `xeca_link.shortage`).

### J.3. Trình tự bật
1. Phát hành XECA Kho vận (nhận được `transport_request.shortage_declined`), để thiết lập `off`.
2. Phát hành gói, chạy migration; thiết lập Lilog để `off`.
3. Đặt XECA `xeca-khovan.lilog.pickup_shortage_events = approve`. Từ lúc này báo thiếu đi sang Lilog; Lilog còn `off` nên chỉ ghi lịch sử và báo
   chuông thủ kho (thủ kho nhập lại tay như trước).
4. Kiểm Lilog nhận được: một lần báo thiếu thử có lịch sử "XECA: tài xế báo thiếu khi nhận hàng"; XECA không có dòng outbox `dead` loại
   `transport_request.pickup_shortage`.
5. Đặt Lilog `integ.xeca.pickup_shortage_mode = approve`.

Không đảo bước 2 và 3: gói cũ trả 400 cho sự kiện lạ, XECA dừng gửi và **giữ các sự kiện sau của đơn đó** (như Gói H).
Đơn đang chờ lúc chuyển thiết lập: báo thiếu gửi khi Lilog còn `off` thì thủ kho nhập lại tay như thường; không có gì phải gửi bù.

### J.4. Kiểm sau phát hành
- Một đơn chặng 1 thật: tài xế báo thiếu một mặt hàng → thủ kho thấy số chờ duyệt, duyệt → tồn kho tổng tăng đúng lô, hạn dùng → in tờ khai mới →
  tài xế nhận hàng theo số mới.
- Truy vấn chỉ đọc trên Lilog: `SELECT tp_order, shortage->>'state', shortage->>'report_no' FROM xeca_link WHERE shortage IS NOT NULL;`

### J.5. Cách quay lui
Đặt Lilog `integ.xeca.pickup_shortage_mode = off` trước (thủ kho làm tay như cũ), rồi XECA `xeca-khovan.lilog.pickup_shortage_events = off`.
Quay lui gói về 1.0.0: làm hai bước trên trước. Cột `xeca_link.shortage` để lại, không ảnh hưởng.

### J.6. Câu hỏi cho đội quản trị Lilog
1. **Cho phép tự nhập lại phần thiếu** (tài liệu mục 13.3): đợt 1 nhập lại do thủ kho bấm duyệt, dưới tài khoản thủ kho. Khi chuyển `auto`:
   tài khoản dịch vụ `svc-xeca` phải được gán **mọi kho tổng** với quyền tạo phiếu (`wh_inv_create`) và nhập kho (`wh_inv_receive`) — có đồng ý
   gán không? (Trên bộ giả lập đã gán, nhập lại được.)
2. **Phần "đang đi đường" còn treo sau khi nhập lại — lỗi có sẵn, ảnh hưởng cả cách nhập lại bằng tay hiện nay.** Phiếu nhập trả đưa hàng về kho tổng
   nhưng phiếu chuyển kho vẫn ghi phần đó đã xuất, đang đi đường; tổng tồn bị tính dư tới khi "Chốt chênh lệch", và lịch sử ghi "hao hụt".
   Lilog thật có hàm nào đóng phần này với ghi chú "đã nhập lại kho tổng", không ghi hao hụt không? Lilog thật có `wh.inventory.close_shortage`
   ("Chốt chênh lệch") như bộ giả lập không? Tạm thời: hướng dẫn sử dụng mục 5a (chốt tay, ghi lý do).
3. Thủ kho kho tổng có được gán vào kho tổng (`wh_warehouse_user`) chưa, hay dùng quyền "Gắn tất cả các kho"? Nút "Duyệt nhập lại" đòi một trong hai.

### J.7. Hai điểm làm khác đặc tả đã duyệt (đã duyệt giữ ngày 01/12/2026)

Điểm "gửi sự kiện cả khi tài xế báo nhiều hơn" đã **rút**: XECA không cho tài xế nhập vượt số đã xuất ở bước 7 (quy tắc có sẵn, giữ nguyên), câu
báo trên ứng dụng: "Dòng …: … vượt số đã xuất …. Chỉ nhận đúng số đã xuất; hàng thừa để lại kho và báo thủ kho xuất bổ sung trên Lilog nếu cần
gửi thêm." Hàng thực tế nhiều hơn: thủ kho xuất bổ sung trên Lilog và in tờ khai mới (hướng dẫn sử dụng mục 5a).

1. **Huỷ đơn chặng 1 đã xuất kho:** XECA vẫn khoá sửa / huỷ đơn chặng 1 khi kho tổng đã xuất kho, **trừ đúng một trường hợp**: tài xế đã báo
   **không có hàng nào** và đơn đang chờ huỷ. Khi đó BTCOM huỷ vận đơn trên Lilog thì XECA nhận lệnh huỷ. Lý do: không có ngoại lệ này thì luồng
   "mọi dòng bằng 0 → BTCOM huỷ đơn" (quyết định 4) bị XECA từ chối.
2. **Phần "đang đi đường" còn treo trên phiếu chuyển kho sau khi nhập lại:** làm **cách (b)** — không có hàm sẵn có phù hợp (hàm "Chốt chênh lệch"
   luôn ghi lịch sử "hao hụt" và đóng nguyên dòng). Xử lý tay theo hướng dẫn sử dụng mục 5a: sau bước 12, người có quyền nhập kho tại kho trung
   chuyển bấm "Chốt chênh lệch" trên phiếu chuyển kho, lý do "Đã nhập lại kho tổng — phiếu NK…". **Lỗi có sẵn của Lilog, ảnh hưởng cả cách
   nhập lại bằng tay hiện nay**; câu hỏi cho đội quản trị Lilog ở J.6 số 2.

Kèm theo (sửa lỗi có sẵn phát hiện khi làm Gói J): nút "Gửi lại" của đơn chặng 1 đã xuất kho mà vận đơn Lilog đã huỷ nay gửi lại **lệnh huỷ**
(trước đây gửi lại báo xuất kho, XECA không nhận).

