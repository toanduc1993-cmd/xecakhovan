# Prompt bàn giao — Tiến độ / thực đạt cho "Chỉ tiêu các kênh" (module kpi)

> Dán nguyên khối dưới đây vào Claude Code (VSCode) khi đang mở repo `lilog1-prod`.
> Phần quản lý cấu hình chỉ tiêu đã xong; việc còn lại là **báo cáo tiến độ / thực đạt theo kênh**.

---

## Bối cảnh (đã có sẵn trong repo)

Mình vừa thêm tính năng **"Chỉ tiêu các kênh"** vào `modules/kpi`, clone từ phần "Chỉ tiêu" của `modules/btnet`. Các file đã tạo/sửa:

- `migrations/1779000000002_kpi-channel-target.js` — 2 bảng:
  - `kpi_channel_target` (header): `id, owner(→wh_storer), name, from_date, to_date, amount, meta, created_at, updated_at`.
  - `kpi_channel_target_detail`: `id, target(→kpi_channel_target CASCADE), detail_group, customer_group(→sale_customer_group), product_category(→product_category), product(→product), amount, percentage`.
- `modules/kpi/models/kpi.channel.target.js` và `kpi.channel.target.detail.js` — clone `bt.target` / `bt.target.detail`. `DETAIL_GROUPS = ['category','customer_group','product']`, tổng `percentage` mỗi nhóm bắt buộc = 100%.
- `modules/kpi/views/channel-target.pug` — màn CRUD (chọn kênh + phân bổ 3 chiều).
- `modules/kpi/index.js` — đã đăng ký 2 model, route `kpi-channel-target`, nhóm menu "Chỉ tiêu các kênh".

### Quyết định thiết kế đã CHỐT (không đổi)
1. **1 kênh / 1 chỉ tiêu** — kênh = chủ hàng = `wh.storer`, lưu ở `owner` trên header.
2. **Tách khỏi btnet** — ngành hàng dùng `product.category` (KHÔNG dùng `bt.category`). Module `kpi` phải độc lập, không `require` sang `modules/btnet`.
3. Quyền dùng lại `kpi_view` (xem) / `kpi_manage` (sửa) trong `modules/kpi/auth.js`.

---

## Nhiệm vụ của bạn

Xây **màn tiến độ + nguồn dữ liệu thực đạt** cho chỉ tiêu kênh, theo khuôn phần tương ứng của btnet, nhưng **scope theo `owner` (kênh)** — đây chính là điểm btnet còn thiếu (xem mục "Lưu ý" cuối).

### Bước 0 — Khảo sát trước khi code (BẮT BUỘC, đừng đoán)
Đọc và hiểu các file btnet làm mẫu:
- `modules/btnet/views/target-progress.pug` — màn "Tiến độ chỉ tiêu": đọc 1 `bt.target` theo id, nếu có `report_id` thì POST `rp-data` (kèm `from_date/to_date`), gộp thực đạt theo `product_category` / `customer_group` / `product` rồi tính % so với `detail[*].amount`.
- `modules/btnet-dashboards/models/btd.target.monthly.js` — MV gộp `bt_target` với doanh số `mv_sale_gt_report`/`vw_sale_gt_report` theo tháng. **Đọc kỹ cột của `mv_sale_gt_report`** (đặc biệt `owner`, `customer`, `customer_group`, `product`, `product_category`, `amount`, `month`) — đây là nguồn doanh số thực tế đã có sẵn và CÓ cột `owner`, nên lọc theo kênh được.
- `modules/btnet/index.js` route `bt-target-progress` + cách `rt.get(...)` đăng ký màn tĩnh.

Xác nhận schema thật của `mv_sale_gt_report` (hoặc view tương đương) bằng cách đọc migration/model định nghĩa nó, đừng giả định tên cột.

### Bước 1 — Nguồn thực đạt theo kênh
Thêm một method đọc thực đạt vào model `kpi.channel.target` (vd `progress(id)`), trả về:
- Tổng doanh số thực đạt của `owner` trong `[from_date, to_date]`.
- Bóc tách theo 3 chiều `customer_group` / `product_category` / `product` để map vào từng dòng `detail`.
Lấy dữ liệu từ `mv_sale_gt_report` lọc `owner = target.owner` + khoảng ngày. **Không** đụng tới `modules/btnet`; nếu cần truy vấn SQL, viết trong model `kpi` (như cách `btd.*` tự viết SQL).

### Bước 2 — Màn tiến độ
- Tạo `modules/kpi/views/channel-target-progress.pug` (clone `target-progress.pug`), hiển thị: thông tin kênh + khoảng thời gian, tổng % đạt, và 3 bảng tiến độ theo nhóm (chỉ tiêu vs thực đạt vs %).
- Thêm route `kpi-channel-target-progress` trong `modules/kpi/index.js` (theo mẫu `kpi-channel-target`).
- Thêm link "Tiến độ" ở mỗi dòng trong `channel-target.pug` (mở `kpi-channel-target-progress?id=...`).

### Bước 3 (tùy chọn) — MV theo tháng
Nếu cần dashboard nhiều tháng: clone ý tưởng `btd.target.monthly.js` thành model trong `modules/kpi`, nhưng **chia target theo `owner`** (mẫu số đúng cho từng kênh) — khắc phục đúng điểm yếu của bản btnet.

---

## Quy ước kỹ thuật (giữ đúng repo)
- Endpoint chung: `common-model-read/write/search/execute/delete` (xem cách dùng trong `modules/kpi/views/assign.pug`).
- Component view: `datasource`, `model-select`, `model-search`, `date-picker`, `cleave`, `search-box`.
- Model đọc quan hệ: dùng `includes`/`fields` (vd `fields: ['*','owner.name']` → alias `owner_name`).
- Thứ tự đăng ký model trong `index.js` quan trọng (model được tham chiếu phải đăng ký trước).
- Tiếng Việt cho label/thông báo lỗi.

## Kiểm tra trước khi báo xong (chạy hết, phải sạch)
1. `node -c <từng file .js mới/sửa>` — không lỗi cú pháp.
2. `npx eslint modules/kpi/` — exit 0.
3. Pug compile: `node -e "require('pug').compileFile('modules/kpi/views/channel-target-progress.pug',{basedir:'views/metronic'})"` — không lỗi.
4. Mock-run migration mới (nếu có) bằng pgm giả để xác nhận cột; hoặc `npm run migrate` nếu có DB.
5. Tự rà: model tham chiếu có tồn tại + đúng thứ tự load (`config/dev.js`: `product, warehouse, sale` đứng trước `kpi`).

## Lưu ý nghiệp vụ (đừng lặp lại lỗi của btnet)
Bản btnet `bt_target` KHÔNG có `owner` → khi dashboard lọc theo 1 chủ hàng, "thực đạt" co theo chủ hàng nhưng "chỉ tiêu" vẫn là tổng toàn BTNET ⇒ **% đạt bị lệch** (xem comment trong `btd.target.monthly.js`). Bản kênh này CÓ `owner`, nên hãy đảm bảo cả tử số (thực đạt) và mẫu số (chỉ tiêu) đều scope theo cùng `owner`.

## Sau khi xong
- Chạy migration (nếu thêm) + restart app để nạp route/menu mới.
- Commit theo style repo (vd `feat(kpi): tiến độ thực đạt chỉ tiêu theo kênh`).
