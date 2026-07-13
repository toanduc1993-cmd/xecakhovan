# Ghi chú deploy — phần KPI NVKD + Doanh số kênh (gửi TechLead)

> Nhánh: **`KPI_Update`** (origin, đỉnh `6a0a5bad`, 4 commit). Merge vào **prod**.

---

## 1. Cách merge
- Tạo PR `KPI_Update` → `prod`, dùng **"Squash and merge"** → 1 commit *"Update phan KPI cho NVKD"* trên prod.
- (Nhánh feature có 4 commit là bình thường; không force-push được do rule Liberico — squash-merge xử lý gọn.)

## 2. Migration — chạy SAU khi merge
```bash
npm run migrate up
```
Migrate tự áp dụng mọi migration còn thiếu theo thứ tự. Hai cái thuộc phần KPI có thể pending:

| Migration | Phần | Tác động |
|---|---|---|
| `1779000000002_kpi-channel-target.js` | Chỉ tiêu kênh | Tạo bảng `kpi_channel_target` + `kpi_channel_target_detail` (+index). Có thể prod CHƯA chạy (trước đó menu "Chỉ tiêu các kênh" chưa hiện). |
| `1779000000005_kpi-simplify.js` | KPI NVKD | drop `kpi_condition`; +`kpi_assignment.source`; bỏ `weight/logic/eval_method/grade_scale`; bỏ `kpi_actual.value_detail`. **Chắc chắn pending.** |

> Phần auto-compute / Khách hàng mới / Doanh số kênh / báo cáo ma trận **KHÔNG thêm cột/bảng** — dùng `kpi_assignment.meta` (JSONB) + bảng `sale_order`/`product`/`wh_customer`/`vw_bt_collection_detail` đã có trên prod.

**Nếu migrate báo lỗi:**
- Thiếu `DATABASE_URL`: `DATABASE_URL="postgresql://<user>@<host>:5432/<db>" ./node_modules/.bin/node-pg-migrate up`
- `checkOrder` (2 migration trùng prefix `...002` đã chạy trước): thêm `--no-check-order` (an toàn, vì 005 nằm sau mọi migration đã chạy).

## 3. Restart app — BẮT BUỘC sau migrate
- Seed/cập nhật danh mục KPI qua hook `loaded()`: `CUST_REPEAT`, `COMBO_KEY`, `REVENUE_COLLECTED`, `CUST_NEW_QUALIFIED`, `CHANNEL_REVENUE` (source auto/manual đúng).
- Nạp model/menu **"Chỉ tiêu các kênh"** (nếu prod trước đó chưa deploy phần này).
- Lưu ý vòng đời: `init()` chạy TRƯỚC khi register model kpi.* → danh mục seed ở `loaded()` (đã fix). Không restart thì danh mục không cập nhật.

## 4. Phòng ngừa (KHÔNG thuộc KPI) — kiểm tra cột `res_setting._value`
```sql
SELECT data_type FROM information_schema.columns
WHERE table_name='res_setting' AND column_name='_value';
```
Nếu là `character varying(250)` (không phải `text`):
```sql
ALTER TABLE res_setting ALTER COLUMN _value TYPE text;
```
> Lỗi schema cũ của module `route` (gặp ở local: setting `route.display_photo_types` dài 324 ký tự > 250 làm app crash lúc boot). Prod nhiều khả năng đã `text` — chỉ kiểm tra cho chắc.

## 5. Lưu ý vận hành
- **Xuất Excel** (mẫu chỉ tiêu KPI + báo cáo ma trận chỉ tiêu kênh) cần `aspose.cells.node` — chỉ chạy **Linux x64** (prod OK; máy dev macOS trả 501).
- **KPI "Doanh số kênh"** gắn đơn theo `vw_bt_collection_detail.owner` (cả kênh). Các KPI cá nhân (CUST_REPEAT/COMBO_KEY/REVENUE_COLLECTED/CUST_NEW_QUALIFIED) gắn theo `(sale_order.support = party_id OR created_by = username)` — bắt cả đơn App lẫn đơn back-office.
- "Tính tự động" thực đạt chạy **theo nút** (chưa có job lập lịch — đợt sau).

## ⚠️ 5b. NỢ KỸ THUẬT — view thực thu `vw_bt_collection_detail` (module btnet-dashboards)

**Bối cảnh (T07/2026):** KPI Doanh số NVKD từng bị bug "mọi NVBH đều 0" ở cột Doanh số sau CK.
Nguyên nhân: thứ tự CASE phân loại trong `revenue_from_gt` (modules/kpi/lib/auto_metrics.js) xét cờ
`is_oem`/`is_other` TRƯỚC combo/bậc thang, trong khi:
- SP **cha combo** bị gắn `is_other=true` → doanh số combo nuốt vào 'khac';
- SP **bậc thang** (Redbull, Coke, mì...) gắn CẢ `is_other=true` VÀ `is_bac_thang=true` → nuốt vào 'khac'.

**Đã fix (chỉ phía KPI):** thứ tự mới `combo → oem → bac_thang → khac(is_other) → other`;
GĐKD gộp Phân phối = khac + other + combo + bac_thang (tổng kênh không đổi).

**CÒN NỢ:** view **`vw_bt_collection_detail`** (modules/btnet-dashboards/models/btd.collection.detail.js:97-104)
trong CODE REPO vẫn xét `is_other` trước `is_bac_thang`/combo. View đang chạy trên DB nhiều khả năng
là BẢN CŨ (nên `thu_bac_thang` vẫn ra số đúng). **Nếu ai đó chạy sync/init lại view này theo code hiện
tại → thực thu Bậc thang/Combo của mọi NVBH sẽ đột ngột về 0** (lặp lại đúng bug trên, phía thực thu).

**Việc cần làm khi quay lại:**
1. So thứ tự CASE của view trên DB thật vs code repo (`\d+ vw_bt_collection_detail` / pg_get_viewdef).
2. Sửa `btd.collection.detail.js` cho cùng thứ tự với `revenue_from_gt` (combo → oem → bac_thang → is_other).
3. Đánh giá ảnh hưởng các dashboard khác đang dùng `thu_khac`/`thu_bac_thang` trước khi sync.

## 6. Nội dung đã có trong bản này
- KPI NVKD rút gọn: đánh giá chỉ còn **% = thực đạt/chỉ tiêu** (bỏ điều kiện/công thức/xếp loại/trọng số).
- Auto-compute 3 KPI: Doanh số (theo loại hàng), Số lượng Combo trọng điểm, Số lượng KH mua lại.
- KPI "Khách hàng mới" (nhập tay + số tham chiếu tự động).
- KPI "Doanh số kênh (giám đốc)" tham chiếu chỉ tiêu kênh (G20/Phân phối theo tỉ lệ).
- Báo cáo **CHỈ TIÊU doanh số theo nhóm thành viên** (ma trận) — web (màn Tổng hợp KPI) + Excel.
- Màn "Chỉ tiêu các kênh": thêm nút Sửa/Xoá từng dòng.
- *(Báo cáo Thực đạt + % theo nhóm thành viên là báo cáo riêng — CHƯA làm.)*
