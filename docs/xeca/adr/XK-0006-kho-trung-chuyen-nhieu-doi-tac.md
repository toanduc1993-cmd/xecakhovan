# ADR XK-0006 — Kho trung chuyển (hub) nhiều đối tác

- **Trạng thái:** Proposed — chờ Arch Lead (thêm entity `xeca_hub` phía Lilog, `kv_hub` phía XECA)
- **Ngày:** 2026-10-06
- **Người duyệt:** Arch Lead

## Bối cảnh

Bản đầu cố định đúng một "Kho Sao Nghệ":
- **Lilog:** setting `integ.xeca.sn_warehouse` và `integ.xeca.sn_location`. Lilog nhận ra chặng bằng điều kiện "kho đến / kho xuất **bằng** kho SN".
- **XECA:** một toạ độ kho (`xeca-khovan.geo.warehouse`), một điểm bàn giao tại bến (`geo.station`), một bộ thông tin pháp nhân cho tờ khai (`xeca-khovan.tokhai.*`).

Thực tế có thể phát sinh kho trung chuyển thứ hai **của đối tác khác**, ví dụ Văn Minh, hoàn toàn không liên quan Sao Nghệ. Đối tác mới có kho, điểm bàn giao tại bến, nhà xe và pháp nhân riêng.

Danh sách nhiều kho không nên để trong setting:
- không có khoá ngoại tới kho và vị trí;
- không kiểm được trùng lặp;
- khó sửa trên giao diện.

## Quyết định

1. **Khái niệm "kho trung chuyển" (hub)** thay cho "Kho Sao Nghệ" trong dữ liệu và code. Mỗi hub thuộc một **đối tác** (`partner`, ví dụ "Sao Nghệ", "Văn Minh").
   - Chặng 1 = Kho nguồn → **hub**.
   - Chặng 2 = **hub** → Bưu điện.

2. **Lilog (chủ dữ liệu kho), bảng `xeca_hub`** trong module `integ-xeca`:
   - cột: `id` UUID, `warehouse` (FK `wh_warehouse`, duy nhất), `receive_location` (FK `wh_location`, vị trí nhập ở b12), `partner`, `active`, timestamps;
   - nhận ra chặng: chặng 1 nếu phiếu INTERNAL có kho đến **thuộc** hub đang hoạt động; chặng 2 nếu phiếu SHIP có kho xuất **thuộc** hub;
   - vị trí nhận b12 lấy theo hub của phiếu;
   - màn Tạo yêu cầu XECA cho chọn hub (chỉ có một hub thì tự chọn);
   - setting `integ.xeca.sn_warehouse` / `sn_location` **bỏ hẳn**. Chưa có hub nào thì không tạo được yêu cầu XECA.

3. **Lilog → XECA:** payload thêm `hub = {code, name, partner, address, lat, lng}`, lấy từ kho và địa chỉ kho trên Lilog.

4. **XECA, bảng `kv_hub`** — thông tin vận hành Lilog không có:
   - cột:
     - `code` (duy nhất, = mã kho Lilog), `name`, `partner`, `address`, `lat`, `lng`;
     - `station_name`, `station_lat`, `station_lng` (điểm bàn giao tại bến, b8/b9), `radius_m`;
     - thông tin tờ khai: người nhận, đơn vị vận tải, tuyến;
     - `active`.
   - Ingest tự tạo / cập nhật `code`, `name`, `partner`, `address`, `lat`, `lng` theo payload. **Không ghi đè** các trường vận hành nhập trên web.
   - `kv_request.hub` (FK). Ingest **bắt buộc** `payload.hub` khi tạo yêu cầu.
   - Geofence b8/b11 và bên nhận / nhà xe / tuyến trên tờ khai b9 **chỉ** lấy theo hub của yêu cầu. Hub chưa nhập toạ độ thì bỏ qua kiểm tra geofence (màn Kho trung chuyển cảnh báo "thiếu cấu hình").
   - Setting `xeca-khovan.geo.*` và `xeca-khovan.tokhai.receiver.*` / `carrier.*` / `route` **bỏ hẳn**. Chỉ giữ `xeca-khovan.tokhai.sender.*` (bên gửi = BTCOM, chung mọi hub).

5. **Không fallback về setting, không chuyển đổi dữ liệu:** hệ thống chưa có dữ liệu thật. Tờ khai đã chốt (`meta.tokhai`) không đổi.

6. **Nhãn chung, không gắn tên đối tác:**
   - trạng thái, thông báo, gợi ý trên web và app dùng "đối tác", "kho trung chuyển";
   - vai trò "XECA - Tài xế Sao Nghệ" đổi thành "XECA - Tài xế đối tác". `ensureRoles` đổi tên role cũ tại chỗ (giữ id, người đang gán giữ quyền);
   - nơi cần tên cụ thể (danh sách, chi tiết yêu cầu, thẻ việc trên app) lấy `hub.partner` / `hub.name` của yêu cầu.

## Ngoài phạm vi (làm khi có hub thứ hai thật)

- **Phân quyền vận hành theo hub:** hiện `kv_ops_3pl` thấy theo chủ hàng. Hai đối tác khác nhau sẽ cần gán vận hành và tài xế theo hub/đối tác.

## Hệ quả

- Mở hub mới chỉ là cấu hình:
  - Lilog: tạo kho có địa chỉ và toạ độ, vị trí nhận, thêm dòng `xeca_hub`;
  - XECA: điểm bàn giao, thông tin tờ khai trong `kv_hub`.
- Hai bảng mới cần Arch Lead xác nhận (quy tắc "thêm canonical entity mới → ADR").
