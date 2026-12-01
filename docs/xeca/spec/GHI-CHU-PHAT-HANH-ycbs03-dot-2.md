# Ghi chú phát hành – YCBS-03 đợt 2 (phần còn lại, phát hành cùng đợt 1)

| Mục | Nội dung |
|---|---|
| Gửi | Đội triển khai XECA Kho vận; Đội quản trị Lilog; Đối soát; Ban sản phẩm; người phát hành ứng dụng tài xế |
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2, mục 5–10; quyết định mặc định của người quản lý dự án ngày 01/12/2026 (đợt 2) |
| Kho mã | Nhánh tích hợp `dot-2/ycbs03` ở cả ba kho (`xecakhovan`, `integ-XECA` tách từ `dot-1/ycbs03`; `App-drive` tách từ `main`). Mỗi gói một nhánh `feature/ycbs03-goi-<x>-…` |
| Phiên bản | Gói `@liberico-ai/integ-xeca` **2.1.0**; ứng dụng XECA Tài xế **1.2.0** (bản dựng 8). Phiên bản tối thiểu của ứng dụng **chưa nâng** — bản 1.1.0 vẫn dùng được |
| Nội dung | Gói C – Số kiện (YC3-04). Các gói D, I (phần còn lại), J (phần ứng dụng), E, F bổ sung vào tệp này khi xong |
| Quan hệ với đợt 1 | Phát hành **cùng** đợt 1: làm toàn bộ ghi chú phát hành đợt 1 (`GHI-CHU-PHAT-HANH-ycbs03-dot-1.md`, bản chốt `CHOT-DOT-1-ycbs03.md`) trước, rồi các mục dưới đây. Nhánh `dot-2/ycbs03` đã chứa toàn bộ đợt 1 |

**Nguyên tắc chung của đợt 2**
- **Bên nhận phát hành trước:** XECA Kho vận (bản `dot-2/ycbs03`) → gói 2.1.0 trên Lilog → ứng dụng 1.2.0.
- **Mọi hành vi mới bật bằng thiết lập, mặc định tắt.** Phát hành xong mà chưa bật thì hệ thống chạy như đợt 1.

---

## Gói C – Số kiện và đối chiếu kiện (YC3-04)

Nhánh `feature/ycbs03-goi-c-so-kien` ở cả ba kho. Đặc tả: `docs/xeca/spec/SPEC-ycbs03-goi-C-so-kien.md`.

### C.1. Thay đổi người dùng sẽ thấy (khi đã bật)

- **Số kiện** = số thùng nguyên + số kiện gom hàng lẻ. Ví dụ 25 chai, 12 chai một thùng: "2 thùng + 1 chai"; thêm 1 kiện gom lẻ: 3 kiện.
- **Thủ kho kho tổng (Lilog):** ô "Kiện gom lẻ" (không bắt buộc) cạnh nút "Xuất kho XECA"; chi tiết đơn hàng có cột số kiện, tổng số kiện,
  chữ đỏ "thiếu quy cách".
- **Vận hành XECA:** cột "Số kiện" ở danh sách yêu cầu; chi tiết yêu cầu có số kiện, cảnh báo thiếu quy cách / chưa nhập kiện gom lẻ; thao tác
  "Nhập kiện gom lẻ" (chặng 1, trước bước 7).
- **Vận hành đối tác:** thao tác "Số kiện" ở bước 17 (kiện gom lẻ, sửa tổng — lệch số tính phải ghi lý do); ô "Số kiện thực nhận" ở bước 12.
- **Tài xế (ứng dụng 1.2.0):** màn chi tiết việc hiện "Số kiện phải nhận" và số kiện từng dòng; bước 7, 9 nhập số kiện — khớp thì xác nhận
  một thao tác, lệch thì nhập lý do, ảnh, từng dòng (bước 7 lệch: dùng "Báo chênh lệch"); bước 18 thêm ô số kiện thực giao.
- **Chứng từ:** tờ khai có "Số kiện: n" ở dòng tổng; phiếu xuất kho tổng số kiện gồm cả kiện gom lẻ (hoặc tổng sửa tay).
- **Bảng kê tháng:** cột "Số kiện" có số (chỉ hiển thị, không đổi tiền).

### C.2. Thiết lập mới

| Thiết lập | Hệ thống | Mặc định | Giá trị đích | Điều kiện bật |
|---|---|---|---|---|
| `xeca-khovan.packs.enabled` | XECA Kho vận | `false` | `true` | Sau khi gói 2.1.0 đã lên (để dòng chặng 1 mới có quy cách) |
| `integ.xeca.loose_packs_input` | Lilog | `false` | `true` | Sau khi XECA Kho vận đợt 2 đã lên (XECA cũ không nhận `loose_packs`) |
| `integ.xeca.block_missing_pack` | Lilog | `false` | `true` | Khi BTCOM đã bổ sung quy cách theo bản kê thiếu quy cách (lệnh `xuat-ban-ke.js`, đợt 1 mục G): chạy lại bản kê không còn dòng |

Quyền mới (tự thêm vào vai trò mặc định khi khởi động): `kv_b07_set_loose_packs` → "XECA - Vận hành XECA"; `kv_b17_set_packs` →
"XECA - Vận hành đối tác". Vai trò tự tạo cần quyền này thì gán tay trên màn Vai trò.

### C.3. Trình tự bắt buộc

| Bước | Ai | Việc | Đạt khi |
|---|---|---|---|
| 1 | Đội triển khai | Phát hành XECA Kho vận từ `dot-2/ycbs03` (`deploy/gcp/deploy.sh`). Chạy thử đồng bộ bảng: **chỉ** tạo lại bảng tổng hợp `kv_mv_charge_month` và hai chỉ mục của nó (mục C.4) | Kết quả chạy thử đúng C.4, "Không có lệnh nào làm mất dữ liệu" |
| 2 | Đội quản trị Lilog | Cài gói 2.1.0, chạy migration `1796400000000_integ-xeca-ycbs03-goi-c` | `xeca_link` có cột `loose_packs`; chạy lại migration không lỗi; ba thiết lập Lilog có, đều `false` |
| 3 | Đội triển khai | Đặt `xeca-khovan.packs.enabled = true` | Chi tiết yêu cầu trên web có dòng "Số kiện" |
| 4 | Đội quản trị Lilog | Đặt `integ.xeca.loose_packs_input = true` | Ô "Kiện gom lẻ" hiện cạnh nút "Xuất kho XECA" |
| 5 | Người phát hành ứng dụng | Phát hành ứng dụng 1.2.0 (không nâng phiên bản tối thiểu) | Tài xế cập nhật dần; bản 1.1.0 vẫn làm việc được (nhập từng dòng như cũ) |
| 6 | Đội quản trị Lilog (khi BTCOM xong) | Đặt `integ.xeca.block_missing_pack = true` | Bản kê thiếu quy cách không còn dòng |

Đảo bước 1 và 4: XECA cũ từ chối báo xuất kho có `loose_packs` (trường lạ) — **đơn kẹt ở bước 7**. Nếu lỡ: tắt bước 4, "Gửi lại báo xuất kho"
sau khi XECA đợt 2 đã lên.

### C.4. Đồng bộ bảng XECA: kết quả chạy thử mong đợi

```
kv.charge DO $$ BEGIN ... DROP MATERIALIZED VIEW kv_mv_charge_month; ... END $$
kv.charge CREATE MATERIALIZED VIEW IF NOT EXISTS kv_mv_charge_month AS ... AS packs ...
kv.charge CREATE UNIQUE INDEX IF NOT EXISTS kv_mv_charge_month_charge_relation_unique ON kv_mv_charge_month (charge, relation)
kv.charge CREATE INDEX IF NOT EXISTS kv_mv_charge_month_period_index ON kv_mv_charge_month (period, relation, party)
```
- Chỉ tạo lại **bảng tổng hợp dẫn xuất** (thêm cột `packs`), không thêm / xoá cột bảng nghiệp vụ nào. Chặn màn Bảng kê tháng vài giây, một lần:
  phát hành ngoài giờ như đợt 1.
- Nếu đợt 1 và đợt 2 phát hành cùng lúc: chỉ có một lần tạo lại bảng tổng hợp (bản mới nhất), các dòng khác của đợt 1 (mục B.4) vẫn có.
- Đã chạy thử và đồng bộ trên cơ sở dữ liệu thử ở máy: đúng bốn dòng trên.

### C.5. Kiểm sau phát hành

1. Một đơn chặng 1 có mặt hàng có quy cách: thủ kho nhập 1 kiện gom lẻ khi "Xuất kho XECA" → XECA chi tiết yêu cầu "Kiện gom lẻ: 1 — thủ kho
   nhập trên Lilog"; tờ khai có "Số kiện: n".
2. Tài xế XECA (ứng dụng 1.2.0) nhận hàng bước 7 bằng số kiện; tài xế đối tác bước 9 bằng số kiện; bước 12 vận hành đối tác nhập số kiện
   và từng dòng; bảng kê tháng (kỳ tạm tính) có cột số kiện của đơn.
3. Một tài xế còn ứng dụng 1.1.0 làm bước 9 bằng từng dòng như cũ: được.
4. Sự kiện gửi Lilog không có số kiện: `SELECT count(*) FROM kv_outbox WHERE payload::text LIKE '%packs_received%';` = 0.
5. Lilog: `SELECT tp_order, loose_packs FROM xeca_link WHERE loose_packs IS NOT NULL ORDER BY tp_order DESC LIMIT 20;` (chỉ đọc).

### C.6. Cách quay lui

1. Tắt theo thứ tự ngược: `integ.xeca.block_missing_pack`, `integ.xeca.loose_packs_input` (Lilog) → `xeca-khovan.packs.enabled` (XECA).
   Tắt xong mọi thứ như đợt 1; số kiện đã ghi nằm lại trong dữ liệu, không ảnh hưởng.
2. Quay lui gói về 2.0.0: làm bước 1 trước. Cột `xeca_link.loose_packs` để lại.
3. Quay lui XECA Kho vận về bản đợt 1: làm bước 1, 2 trước. **Không chạy đồng bộ bảng bằng ảnh cũ** (sẽ tạo lại bảng tổng hợp không có cột số
   kiện — không mất dữ liệu nhưng chặn màn Bảng kê vài giây; để nguyên thì mã cũ vẫn đọc được vì chỉ chọn cột cần).
4. Ứng dụng 1.2.0 với máy chủ đã tắt / quay lui: tự về biểu mẫu cũ (máy chủ không trả phần số kiện).

### C.7. Lỗi có sẵn đã sửa

- **Dòng chặng 1 mất quy cách và đơn giá khi XECA tách dòng theo lô** sau báo xuất kho của Lilog (`lib/ingest.js`). Đơn đã được báo xuất kho
  **trước** khi phát hành vẫn thiếu quy cách: hiện "thiếu quy cách", tài xế nhập từng dòng như cũ.
- **Gói không gửi quy cách cho dòng chặng 1** (chỉ chặng 2 có): nay gửi `pack_size` cho cả hai chặng (trường có sẵn, XECA cũ và mới đều nhận).

### C.8. Việc phải kiểm trên Lilog thử

| # | Kiểm | Đạt khi |
|---|---|---|
| C1 | Cài gói 2.1.0, migration Gói C | Cột `xeca_link.loose_packs`; chạy lại không lỗi |
| C2 | "Xuất kho XECA" có / không nhập kiện gom lẻ, khi bật `integ.xeca.loose_packs_input` | Có số: XECA nhận đúng số; để trống: XECA giữ số Vận hành XECA nhập |
| C3 | "Gửi lại báo xuất kho" của đơn có kiện gom lẻ | Sự kiện gửi lại vẫn có `loose_packs` |
| C4 | Chi tiết đơn hàng của đơn có mặt hàng thiếu quy cách | Chữ đỏ "thiếu quy cách"; tổng số kiện để trống |
| C5 | Bật `integ.xeca.block_missing_pack`, tạo yêu cầu có mặt hàng thiếu quy cách (cả "Tạo yêu cầu XECA" và tạo từ phiếu xuất kho) | Không tạo được, câu báo nêu mã hàng |
| C6 | Quy cách theo đơn vị dòng: mặt hàng nhập theo thùng (1 thùng = 12 đơn vị cơ bản) | Chi tiết đơn hàng "n thùng" (quy cách 1) |

### C.9. Môi trường thử ở máy (nhóm phát triển)

Đã chạy đồng bộ bảng XECA (`xeca_khovan_test`) và migration Gói C (`lilog_sim_test`, hai lần không lỗi). Đơn chạy thử hai chiều của nhóm phát
triển (không thuộc dữ liệu bấm thử): VD71 (trước khi sửa gói gửi quy cách chặng 1 — thiếu quy cách), VD72 (chặng 1 trọn bước 12), VD73 (chặng 2
trọn bước 18), VD74 (có mặt hàng MUOI1 thiếu quy cách).
