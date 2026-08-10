# Mẫu In module KPI — hướng dẫn tạo trên giao diện

Module KPI **không** seed sẵn mẫu in. Theo nếp chung của hệ thống (giống sale / purchase /
transport), module chỉ đăng ký **nhóm mẫu in** vào `res_enum`; còn file `.xlsx` và bảng ánh xạ ô
do nghiệp vụ tự upload/cấu hình ở **System Settings → Mẫu In**, làm một lần cho mỗi môi trường
(file lưu ở `assets/print-templates/`, nằm ngoài git nên lab và prod phải làm riêng).

Hai nhóm đã đăng ký (chạy `node scripts/setup.js install kpi`, hoặc tự có sau khi khởi động lại
app vì hook `loaded()` cũng seed):

| Nhóm (evalue) | Tên | Màn hình gọi in |
|---|---|---|
| `kpi.overview` | Chỉ tiêu KPI | Tổng hợp KPI đã gán |
| `kpi.results` | Kết quả KPI | Theo dõi % thực đạt |

## Các bước tạo một mẫu

1. Vào **System Settings → Mẫu In → Create**.
2. Điền: **Tên** (tuỳ ý), **Module** = `kpi`, **Model** = `kpi.assignment`, **Nhóm** = chọn
   *Chỉ tiêu KPI* hoặc *Kết quả KPI*, **Sheet** = `0`.
3. **File mẫu**: upload file `.xlsx` bố cục theo mẫu nghiệp vụ đang dùng.
4. Sang tab **JSON**, dán bảng ánh xạ tương ứng ở dưới, bấm **Update**, rồi **Lưu lại**.
5. Ra màn KPI, bấm biểu tượng **máy in** → chọn mẫu → **Excel / PDF / Print**.

Lưu ý khi thiết kế file mẫu:

- Cột **% hoàn thành** và dòng **Tổng cộng** nên để **công thức Excel** sẵn trong file
  (`=F18/E18`, `=SUM(E18:E22)`); hệ thống chỉ đổ số thô, Excel tự tính.
- Vùng dữ liệu cần **một dòng mẫu** tại ô khai trong `cell`. Có nhiều nhân sự thì hệ thống chèn
  thêm dòng và copy định dạng của dòng mẫu. Nên chừa vài dòng đệm trong vùng `SUM` để công thức
  tổng giãn đúng khi chèn.
- Mỗi mẫu chỉ nên có **một** vùng mảng nở ra. Nếu có hai vùng (ví dụ khối Giám đốc ở trên và khối
  NVBH ở dưới) mà khối trên nhiều hơn một dòng, hàm đổ dữ liệu của lõi bị lệch một dòng ở khối
  dưới — hạn chế đã biết của `core/db/models/res.printable.js`.

## Các trường dữ liệu dùng được

Nguồn: `modules/kpi/lib/print_data.js`. Mỗi dòng in là **một nhân sự**; KPI nằm trong dòng đó,
khoá theo **mã loại KPI** — nên thêm loại KPI mới chỉ cần thêm cột trong file + một dòng ánh xạ.

Trường mức tài liệu: `title`, `title_targets`, `period_label` (07/2026), `month`, `year`,
`owner_name`, `from_label`, `to_label`.

Danh sách nhân sự: `gdkd` (giám đốc), `gsbh` (giám sát), `nvbh` (nhân viên), `rows` (cả ba),
kèm dòng tổng `total_gdkd`, `total_gsbh`, `total_nvbh`.

Trong một dòng nhân sự: `$index` (số thứ tự), `name`, `name_phone` ("Tên - SĐT"), `phone`,
`position` (GĐDA/GSBH/NVBH), `position_full`, `region`, `note`.

Trong một ô KPI (`<MÃ_KPI>.<trường>`):

| Trường | Ý nghĩa |
|---|---|
| `ct` | Chỉ tiêu |
| `td` | Thực đạt — với KPI doanh số là **thực thu kế toán** (mẫu số tính %) |
| `dt` | Doanh số sau chiết khấu (gồm VAT); trống với KPI không phải doanh số |
| `pct` | % đạt dạng 0..100 |
| `ratio` | % đạt dạng 0..1 — dùng khi ô Excel định dạng phần trăm |
| `lines.<key>.<ct/td/dt>` | Breakdown: combo, bac_thang, cat, rest, vnpost… |

Mã KPI hiện có: `VNPOST_REVENUE`, `VNPOST_MEMBER_NEW`, `RUOU_NUOC_REVENUE`, `RUOU_COVERAGE`,
`NHOM3_REVENUE`, `NHOM3_CUST_REPEAT`, `CUST_REPEAT`, `COMBO_KEY`, `REVENUE_PAIR1`,
`REVENUE_PAIR2`, `GD_CHANNEL_REVENUE`.

## Bảng ánh xạ mẫu — Kết quả KPI

Khớp mẫu "(PKD - BTNET) - ĐÁNH GIÁ CÔNG VIỆC": khối Giám đốc dòng 9, khối NVBH dòng 18.

```json
[
 {"cell": "A2", "value": "title"},
 {"cell": "A3", "value": "period_label", "format": "Tháng: {}"},
 {"cell": "A9", "value": "gdkd", "cols": [
   ["A", "$index"], ["B", "name"], ["D", "position"],
   ["F", "GD_CHANNEL_REVENUE.lines.rest.ct"], ["G", "GD_CHANNEL_REVENUE.lines.vnpost.ct"], ["H", "GD_CHANNEL_REVENUE.lines.cat.ct"],
   ["J", "GD_CHANNEL_REVENUE.lines.rest.dt"], ["K", "GD_CHANNEL_REVENUE.lines.vnpost.td"], ["L", "GD_CHANNEL_REVENUE.lines.cat.dt"],
   ["N", "GD_CHANNEL_REVENUE.lines.rest.td"], ["P", "GD_CHANNEL_REVENUE.lines.cat.td"]]},
 {"cell": "A18", "value": "nvbh", "cols": [
   ["A", "$index"], ["B", "name"], ["C", "name_phone"], ["D", "position"],
   ["E", "VNPOST_REVENUE.ct"], ["F", "VNPOST_REVENUE.td"],
   ["H", "VNPOST_MEMBER_NEW.ct"], ["I", "VNPOST_MEMBER_NEW.td"],
   ["K", "RUOU_NUOC_REVENUE.ct"], ["L", "RUOU_NUOC_REVENUE.dt"], ["M", "RUOU_NUOC_REVENUE.td"],
   ["O", "RUOU_COVERAGE.ct"], ["P", "RUOU_COVERAGE.td"],
   ["R", "NHOM3_REVENUE.ct"], ["S", "NHOM3_REVENUE.dt"], ["T", "NHOM3_REVENUE.td"],
   ["V", "NHOM3_CUST_REPEAT.ct"], ["W", "NHOM3_CUST_REPEAT.td"]]}
]
```

## Bảng ánh xạ mẫu — Chỉ tiêu KPI

Khớp mẫu "2607_Chỉ tiêu BTNET": khối Giám đốc dòng 6, GSBH dòng 12, NVBH dòng 17. Các cột chia
theo nhóm khách (Key Account / Sỉ lớn / Shop) hệ thống chưa có dữ liệu — để trống, nhập tay.

```json
[
 {"cell": "A1", "value": "title_targets"},
 {"cell": "A6", "value": "gdkd", "cols": [
   ["A", "$index"], ["B", "region"], ["C", "name"], ["D", "position_full"]]},
 {"cell": "B12", "value": "gsbh", "cols": [
   ["B", "$index"], ["C", "name"], ["D", "position_full"],
   ["E", "CUST_REPEAT.ct"], ["F", "COMBO_KEY.ct"],
   ["G", "REVENUE_PAIR1.lines.combo.ct"], ["H", "REVENUE_PAIR1.lines.bac_thang.ct"],
   ["I", "VNPOST_REVENUE.ct"], ["J", "RUOU_NUOC_REVENUE.ct"], ["K", "note"]]},
 {"cell": "B17", "value": "nvbh", "cols": [
   ["B", "$index"], ["C", "name"], ["D", "position_full"],
   ["E", "VNPOST_REVENUE.ct"], ["F", "VNPOST_MEMBER_NEW.ct"],
   ["G", "RUOU_NUOC_REVENUE.ct"], ["H", "RUOU_COVERAGE.ct"],
   ["I", "NHOM3_REVENUE.ct"], ["J", "NHOM3_CUST_REPEAT.ct"], ["K", "note"]]}
]
```

## Dọn bản ghi cũ

Trước đây module seed sẵn hai bản ghi mẫu in giữ chỗ với `template = '-'` (thời kỳ mẫu in dựng
bằng code). Bản ghi kiểu đó **bấm in sẽ không ra file và không báo lỗi** — hệ thống đi tìm file
tên `-`, tiến trình dựng file chết, server trả về rỗng. Kiểm tra và xử lý:

```sql
SELECT id, name, category, template FROM res_printable WHERE category LIKE 'kpi.%';
```

Thấy `template = '-'` thì mở bản ghi đó trên màn Mẫu In, upload file mẫu và dán bảng ánh xạ
(dùng lại chính bản ghi đó), hoặc xoá đi rồi tạo mới theo các bước trên.
