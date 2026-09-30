# Nghiên cứu khả thi — XECA Kho vận (clone Lilog, giữ module Kho + Vận)

| Mục | Nội dung |
|---|---|
| Ngày | 28/09/2026 |
| Đầu vào | URD `XECA-URD-3PL-SN` v1.2 (20 bước); repo Lilog `/workspace/projects/ai/lilog1` (v1.6.1); app tài xế Lilog `/workspace/projects/ai/shipperapp`; app tài xế XECA `s22nbaeqxeca-mb-driver` |
| Người đọc | Arch Lead, Tech Lead, Ban sản phẩm XECA |
| Trạng thái | Nháp để review — **chưa sửa URD**; các đề xuất chỉnh URD ở mục 8 |

---

## 1. Kết luận

**Khả thi, có điều kiện.** Clone Lilog và chỉ giữ Kho + Vận + phần chung là làm được mà không phải viết lại lõi. Lilog đã có sẵn:

- Mô hình kho đa chủ hàng, đa kho, theo lô/hạn dùng, gợi ý FEFO, chuyển kho có trạng thái “hàng đi đường”.
- Vận đơn, chuyến xe, app tài xế.
- Hàng đợi Bull cùng mẫu đồng bộ hai chiều với hệ thống ngoài. Đây chính là mẫu `btcom_v3` mà module kho đang dùng.

Tuy vậy, có 4 điều kiện phải chấp nhận trước khi bắt tay:

1. **Một sổ kho duy nhất ở Lilog BTCOM** (đã chốt 28/09).
   - Mọi yêu cầu xuất kho phát sinh từ BTCOM.
   - XECA (Sao Nghệ) chỉ chuyển trạng thái, ghi nhận số thực tế, lô, hạn dùng lúc nhập, rồi đồng bộ về.
   - Tồn kho, lô và hạn dùng tại Kho SN do Lilog BTCOM làm chủ (mục 2).
   - Vẫn cần ADR ghi nhận quyết định này (Hard rule 9).
2. **Lilog BTCOM cũng phải sửa.** Hướng mới không phải “BTCOM giữ nguyên”:
   - Đẩy vận đơn sang XECA: provider vận chuyển trong Lilog hiện chỉ là khung rỗng.
   - Nhận trạng thái trả về để nhập hoặc xuất phiếu kho trên Lilog.
   - Việc sửa này thuộc repo của đội Lilog, phải phối hợp.
   - Phạm vi sửa phía Lilog chỉ gồm: tạo yêu cầu, giữ lô, nhận trạng thái, duyệt chênh lệch và đổi lô. BTCOM không còn tài xế hay chuyến xe trong luồng (đã chốt 28/09, mục 2).
3. **App tài xế phải làm lại phần lớn.** shipperapp chưa có hàng đợi ngoại tuyến, thông báo đẩy qua Firebase (FCM), GPS/geofence, danh mục tích theo dòng hay mã bàn giao. URD mục 8.1 là khối việc lớn nhất.
4. **“Nhóm Zalo vận hành ba bên” không tự động hoá được bằng API chính thức.** Zalo OA không gửi được vào nhóm chat. Đã chốt thay bằng thông báo đẩy trên app + nhóm Telegram (D4).

Ước lượng (mục 7), sai số ±30%:

| Cách làm | Công sức | Thời gian lịch | Đội |
|---|---|---|---|
| Truyền thống | ~27–29 tuần-người | ~9–10 tuần | 3 BE + 1 Mobile + 1 QA |
| **AI làm dev chính** | ~12–14 tuần-người (người) | **~6–7 tuần** | 1 Tech Lead + 1 Mobile + 1 QA |

---

## 2. Kiến trúc đề xuất

```
┌───────────────────────────┐   REST: yêu cầu xuất kho/vận chuyển ┌────────────────────────────────┐
│  Lilog BTCOM (hiện có)    │ ──────────────────────────────────▶ │  XECA Kho vận (clone Lilog)     │
│  - Đơn bán bưu điện       │                                     │  - Vận đơn chặng 1, chặng 2     │
│  - Phiếu chuyển kho HN→SN │ ◀────────────────────────────────── │  - Điều phối tài xế XECA + SN   │
│  - Phiếu xuất SN→VNPOST   │   Webhook trạng thái (queue)         │  - Web vận hành XECA, Sao Nghệ  │
│  - CHỦ tồn/lô Kho SN      │                                     │  - API cho app tài xế           │
└───────────────────────────┘                                     └────────────────────────────────┘
   BTCOM chỉ tạo yêu cầu, duyệt chênh lệch/đổi lô                    ▲ App tài xế XECA mới (fork shipperapp):
                                                                       tài xế XECA (HN) + tài xế Sao Nghệ
```

- **Kiểu tích hợp:** REST API + Message Queue (Bull), nằm trong 3 pattern cho phép. Không bên nào đọc DB của bên kia.
- **Đơn vị trao đổi:** 1 **phiếu xuất kho** (`wh.inventory`) + 1 **vận đơn** (`tp.order`, carrier = XECA) trên Lilog BTCOM ⇒ 1 bản ghi tiếp nhận (vận đơn + phiếu kho tương ứng) trên XECA Kho vận. Khoá idempotent là `source_system + source_id` của vận đơn.
- **Phân vai (đã chốt 28/09):** BTCOM **chỉ tạo yêu cầu xuất kho/vận chuyển** trên Lilog, và duyệt khi có chênh lệch hoặc đề xuất đổi lô. **Toàn bộ phần còn lại do XECA đảm nhiệm** trên hệ thống và app XECA mới, gồm:
  - vận hành XECA phân công tài xế chặng Hà Nội (b5);
  - **tài xế XECA** nhận việc, nhận hàng tại kho tổng BTCOM, giao ra bến (b6–8). URD gọi nhầm vai này là “tài xế nội bộ BTCOM”;
  - Sao Nghệ (đối tác của XECA) làm chặng xe khách, kho và giao bưu điện (b3–4, b9–20).
- **Ánh xạ hai lần BTCOM thao tác:**

| Lần | Trên Lilog BTCOM | Trên XECA Kho vận | Sự kiện trả về Lilog BTCOM |
|---|---|---|---|
| 1 — HN → Kho SN | Phiếu **chuyển kho** (INTERNAL, op 5) Kho HN → Kho SN + vận đơn | Vận đơn chặng 1 + danh mục dòng hàng (chỉ đọc); b3–b12 đều trên XECA | Tiếp nhận/từ chối (b3); **tài xế XECA đã nhận hàng tại kho tổng + số thực nhận** (b7) → Lilog `ship()` ⇒ hàng đi đường; đã bàn giao cho Sao Nghệ tại bến (b9, chỉ để theo dõi); **số thực nhập, lô, hạn dùng theo dòng + chênh lệch** (b12) → Lilog `receive()` tạo lô tại Kho SN |
| 2 — Kho SN → VNPOST | Phiếu **xuất** (SHIP) từ Kho SN, **BTCOM chọn và giữ lô** (`hold` + `_allocated`) + vận đơn | Bản sao lệnh giao, **lô/hạn dùng BTCOM đã chọn** (chỉ đọc) | Xác nhận/từ chối (b15), đã xuất kho (b17) → Lilog `ship()` đúng lô đã giữ; đã giao, số thực giao (b18); hoàn tất kèm ảnh (b19); trả về kho (b18 ngoại lệ) → Lilog nhập trả |

**Nguyên tắc chủ sở hữu dữ liệu (đã chốt, cần ghi ADR):**
- **Lilog BTCOM là chủ duy nhất** của phiếu kho, tồn kho, lô, hạn dùng tại Kho SN và danh mục sản phẩm.
- **XECA Kho vận là hệ thống thực thi** vận chuyển và bàn giao. XECA không có sổ tồn riêng, và không được tạo, sửa hay huỷ phiếu kho hoặc dòng hàng. Các thao tác XECA được làm:
  - chuyển trạng thái theo luồng 20 bước;
  - ghi số thực tế kèm lý do và ảnh;
  - ghi lô và hạn dùng khi nhập kho (b12), vì đây là dữ liệu chỉ đọc được từ hàng thật;
  - gửi đề xuất cho BTCOM duyệt, ví dụ đề xuất đổi lô.
- Màn “tồn tại Kho SN” trên XECA chỉ để hiển thị, lấy từ Lilog BTCOM, không dùng để quyết định.
- Mọi chênh lệch do BTCOM chốt trên Lilog: chấp nhận hao hụt, đóng phần thiếu, xuất tiếp phần còn lại.

**Lý do chọn Lilog BTCOM làm chủ:**
1. Hàng là tài sản của BTCOM, và phiếu xuất luôn phát sinh từ BTCOM. Chủ dữ liệu trùng với chủ nghiệp vụ nên đúng Hard rule 9: mỗi thực thể có đúng 1 hệ thống làm chủ.
2. Không phát sinh hai sổ tồn, không cần đối soát tồn hai chiều, không có xung đột “bên nào đúng”. Việc này bớt khoảng 1,5 tuần-người so với phương án XECA làm chủ tồn.
3. Lilog đã có sẵn chuyển kho đi đường, nhập theo lô, FEFO, giữ lô. XECA không phải dựng lại logic kho.
4. Phạm vi trách nhiệm của XECA và Sao Nghệ rõ ràng: chịu trách nhiệm số thực tế mình ghi, không chịu trách nhiệm quyết định tồn.

**Đánh đổi:** nếu Lilog BTCOM gián đoạn, XECA vẫn ghi nhận thao tác nhưng tồn kho chưa được cập nhật. Sự kiện được xếp hàng đợi và gửi lại, nên chỉ trễ chứ không mất dữ liệu.

**Chọn lô và hạn dùng: nên để BTCOM chọn**, kèm hai lối xử lý ngoại lệ phía Sao Nghệ:
- **Nhập kho (b12):** Sao Nghệ **ghi** lô và hạn dùng đọc từ bao bì. Đây là dữ liệu gốc, không phải lựa chọn. Lilog dùng dữ liệu này để tạo lô.
- **Xuất kho (b14):** BTCOM chọn lô trên Lilog.
  - Lilog tự gợi ý lô hết hạn trước xuất trước (FEFO); người lập có thể sửa rồi **giữ lô** (`hold`).
  - Phiếu gửi sang XECA đã kèm lô. Sao Nghệ soạn đúng lô đó.
- **Ngoại lệ:** lô được chỉ định không tìm thấy, hỏng hoặc thiếu ⇒ Sao Nghệ bấm “Đề xuất đổi lô / báo thiếu” kèm ảnh.
  - BTCOM duyệt trên Lilog: `release` rồi `hold` lại lô khác, hoặc tách phần thiếu.
  - Sau đó phiếu cập nhật sang XECA. Sao Nghệ **không tự đổi lô**.
- **Lợi ích:** lô trên sổ luôn khớp lô thực xuất, BTCOM kiểm soát FEFO và hàng cận hạn, đối soát đơn giản.
- **Rủi ro:** thêm một vòng duyệt khi lô thực tế lệch sổ. Giảm rủi ro bằng cách đặt SLA duyệt cho BTCOM, ví dụ 1 giờ trong giờ làm việc, và cảnh báo XECA khi quá hạn.
- **Điều kiện kỹ thuật:** sửa FEFO để chạy trên toàn Kho SN (hiện chỉ chạy theo từng vị trí `loc_from`), hoặc quy ước Kho SN chỉ có 1 vị trí.

Danh mục sản phẩm đồng bộ một chiều Lilog BTCOM → XECA (mã, tên, đơn vị, khối lượng, quy cách) để hiển thị và kiểm tải xe.

**Hệ quả của việc XECA làm toàn bộ bước 5–20:**
- **Bàn giao tại bến (b8→9) trở thành bàn giao nội bộ trên cùng hệ thống XECA**, giữa tài xế XECA và tài xế Sao Nghệ. Không còn phải đồng bộ trạng thái bước 6–8 qua lại giữa Lilog và XECA như URD v1.2 (mục 1.3, 10).
- **Không cần shipperapp cho BTCOM**, không cần chuyến xe nội bộ BTCOM trên Lilog. Lilog BTCOM sửa ít hơn.
- **Điểm bàn giao hàng hoá** giữa các bên nay là b7 (BTCOM → XECA), b9 (XECA → Sao Nghệ), b18 (→ VNPOST). Việc phân định trách nhiệm pháp lý **ngoài phạm vi hệ thống** (D9). Hệ thống chỉ ghi nhận bằng chứng bàn giao tại từng điểm.
- Bước 7 có xác nhận của **thủ kho BTCOM** (đã chốt D10): tài xế XECA đếm và nhập số thực nhận; thủ kho BTCOM xác nhận ngay trên app tài xế (PIN/OTP qua SMS hoặc ký trên màn hình), không cần tài khoản riêng. Nếu lệch, BTCOM duyệt trên Lilog trước khi xe rời kho.

Phụ lợi: hướng này **đưa Sao Nghệ ra khỏi Lilog BTCOM**. Nhờ vậy tránh được lỗ hổng phân quyền ở mục 4.3: người dùng Sao Nghệ, nếu có tài khoản trên Lilog BTCOM, sẽ đọc được toàn bộ phiếu và tồn kho Hà Nội của BTCOM.

---

## 3. Phương án tách module (clone)

Lilog nạp module theo danh sách `config.modules` (`core/module.js:45-76`). **Tắt module bằng config, không xoá thư mục.** Cách này giữ khả năng merge bản vá bảo mật từ upstream Lilog.

| Nhóm | Module |
|---|---|
| **Giữ** | `core`, `services`, `system`, `portal`, `assets`, `api`, `product`, `warehouse`, `transport`, `nofrontend`; tuỳ chọn: `sso`, `telegram` |
| **Bỏ** | `sale`, `purchase`, `accounting`, `report`*, `route`, `kpi`, `btnet`, `btnet-dashboards`, `loyalty`, `oem`, `dashboard`, `inquiry`, `btcombo`, `combogao`, `mattermost`, `website`, `integ-*` |
| **Cần “phẫu thuật”** | xem bảng dưới |

\* `report` chỉ cần nếu muốn giữ dashboard chi phí vận chuyển.

| # | Chỗ gãy khi bỏ sale/purchase | Vị trí | Xử lý |
|---|---|---|---|
| 1 | `wh.inventory.search()` luôn gọi `sale.order.return.inventory` → `getModel` ném lỗi, **hỏng màn danh sách phiếu kho** | `warehouse/models/wh.inventory.js:2056` | Bọc `db.hasModel()` |
| 2 | `wh.inventory.line.search()` luôn gọi `pu.order` | `wh.inventory.line.js:153` | Bọc `db.hasModel()` |
| 3 | Báo cáo kho `LEFT JOIN pu_order_line`; view `wh_report_002` | `wh.report.js:146,604,1178,1374,1469`, `wh.report.002.js:51` | Join có điều kiện / bỏ báo cáo |
| 4 | `tp.order` gọi `sale.liability` mỗi lần DELIVERED; `sale.order.line`, `sale.tp.order` khi ghi | `transport/models/tp.order.js:247,556,641`, `transport/worker.js:37` | Bọc `hasModel` |
| 5 | Combo, nhóm khách hàng, MISA export, tab sale/pu của sản phẩm | `combo.order.js`, `wh.customer.js:235,311`, `product.combo.js:69`, `product.mro.js:142` | Tắt tính năng / bọc |
| 6 | Worker kho đẩy trạng thái sang **BTCOM v3** | `warehouse/worker.js:1,285` | **Bắt buộc tắt** trong clone (nếu không, XECA sẽ đẩy nhầm dữ liệu sang BTCOM v3); thay bằng worker đẩy về Lilog BTCOM |
| 7 | Migration của rt/bt/kpi/loyalty/sale (≈30/57 file) chạy lỗi trên DB mới | `migrations/` | Squash thành baseline mới cho clone |
| 8 | Role còn giữ quyền của module đã bỏ | bảng `role.granted` | Dọn khi seed |

Các guard `hasModel` ở mục 1–5 nên được **PR ngược về Lilog upstream** để giảm lệch nhánh.

Quy mô code giữ lại: khoảng 55–60k LOC (JS + Pug), gồm kho 21.6k, vận 11k, system 10.2k, product 5.7k, core 5k, api 2.8k. Bỏ đi khoảng 130k LOC. Bộ test hiện có của kho/vận/product/system: 253 test, 252 pass. Test lỗi duy nhất (`system/test/test_auth.js:448`) là lỗi có sẵn, không do việc tách module.

---

## 4. Đối chiếu URD với năng lực Lilog

### 4.1. Đã có, dùng lại được

| Năng lực | Vị trí trong Lilog |
|---|---|
| Kho, chủ hàng (storer), vị trí, lô = dòng phiếu nhận có `qty_instock` | `warehouse/models/wh.inventory.line.js:34-68` |
| Chuyển kho giữa 2 kho, “hàng đi đường” (SHIPPED → RECEIVED), mang lô/hạn dùng theo | `wh.inventory.js:1126-1316`, `worker.js:137-160` |
| FEFO theo `expired_date`, chọn lô thủ công | `warehouse/lib/inventory-allocator.js:26-165` |
| Vận đơn liên kết dòng phiếu kho | `transport/models/tp.order.wh.js`, `tp.order.js:507-701` |
| Chuyến xe gom nhiều vận đơn, xe có tải trọng | `transport/models/tp.trip.js:575-737` |
| API RPC có JWT, refresh token, Idempotency-Key 24h | `api/index.js:159`, `api/idempotency.js` |
| Upload ảnh (nén) | `api/upload.js` |
| Nhật ký thao tác append-only `sys_log`, lịch sử `tp.order.history`, `wh.invt.history` | `core/db/models/sys.log.js` |
| Sự kiện `model:change` → Bull job có `jobId` idempotent, backoff | `core/db/index.js:40-47,283-301` |
| In mẫu Excel (Aspose) | `core` `res.printable` |
| SMS/ZNS, Telegram | `system/providers/fpt-zns.js`, `telegram/api.js` |

### 4.2. Thiếu, phải làm mới

| # | Yêu cầu URD | Hiện trạng | Việc cần làm |
|---|---|---|---|
| G1 | Trạng thái chi tiết (13 trạng thái đơn giao kho, 7 trạng thái lệnh giao) | `tp.order` có 7 trạng thái; `tp.trip` không có bước nhận/từ chối việc | Mở rộng state machine qua hàm chuyển trạng thái; thêm bảng mốc bước (`step`, ai, lúc nào, thiết bị, toạ độ, cờ đồng bộ trễ) |
| G2 | 3PL xác nhận/từ chối có lý do (b3, b15); tài xế chốt lịch (b4) | Không có | Mới |
| G3 | Bàn giao hai bên (b8→9, b11→12), mã bàn giao 6 số, geofence 500 m | Không có GPS, không có mã | Mới |
| G4 | Tích từng dòng, số thực nhận/giao, **lý do + ảnh** theo dòng | Chỉ có `qty_approved`; không có lý do; phiếu kho không đính ảnh | Thêm trường lý do, ảnh theo dòng; biên bản chênh lệch điện tử |
| G5 | Nhận thiếu → đóng phần chênh lệch | Phần còn lại treo ở SHIPPED, header treo IN_RECEIVING (`wh.inventory.js:1219-1255`) | **Phía Lilog BTCOM:** thêm thao tác “đóng chênh lệch” ghi hao hụt, do BTCOM duyệt |
| G5b | Đề xuất đổi lô / báo thiếu khi soạn hàng (b15–17) | Không có | XECA gửi đề xuất; Lilog BTCOM duyệt (`release` + `hold`) rồi đẩy lại phiếu |
| G6 | Cảnh báo SLA (2h/4h trong khung 7h–19h, 30 phút, 18h, 2 ngày), tồn > 20 ngày | Chỉ có báo cáo tuổi tồn, không có job cảnh báo | Bộ quy tắc SLA theo lịch làm việc + job định kỳ |
| G7 | Thông báo đẩy, gửi lại sau 5 phút, người dự phòng sau 15 phút | Không có FCM; shipperapp chỉ thông báo cục bộ khi poll | Thêm `firebase-admin` (**dependency mới — cần duyệt**) + bảng device token + job nhắc lại; tin nhóm Telegram qua module `telegram` có sẵn |
| G8 | Email (b13, bảng kê) | Không có | **Không làm** (D4): b13 gửi qua app + Telegram; bảng kê tải từ web |
| G9 | Phiếu giao 02 liên có mã QR; **tờ khai gửi hàng điện tử** (b9) | Có hạ tầng in + `qr-image` | Làm 2 mẫu mới; tờ khai sinh tự động tại b9, lưu điện tử, in khi được yêu cầu |
| G10 | Trả hàng VNPOST từ chối → nhập lại kho | Không có luồng trả | Phiếu nhập trả + đồng bộ về Lilog BTCOM |
| G11 | Bảng kê đối soát tháng (kg nhận tại bến, kg nhập, kg giao, lượt, ảnh) | Không có | Báo cáo mới (materialized view, không đọc bảng nghiệp vụ trực tiếp) |
| G12 | Màn hình theo dõi toàn luồng cho XECA | Không có | Mới |
| G13 | Ảnh lưu ≥ 24 tháng | Ảnh lưu **đĩa cục bộ** `public/attachments` | Chuyển sang MinIO (provider đã có) |

### 4.3. Lỗi và rủi ro có sẵn trong Lilog, phát hiện khi khảo sát

| Mức | Vấn đề | Vị trí |
|---|---|---|
| Cao | **Rò rỉ dữ liệu theo kho:** `wh.inventory.search` chỉ lọc theo chủ hàng, không lọc kho; `read()` bỏ qua cả lọc chủ hàng; báo cáo tồn nhận tham số kho mà không kiểm quyền. Người dùng chỉ được gán Kho SN vẫn đọc được phiếu và tồn của mọi kho cùng chủ hàng. | `wh.inventory.js:2045-2050, 2104, 210`; `inventory.js:22` |
| Cao | Ẩn giá chỉ một phần: không có quyền chung “ẩn giá”; báo cáo giá trị tồn hiện giá cho ai có `REPORT_XNT` | `wh.inventory.js:2124-2131`, `wh.inventory.line.js:150-178` |
| TB | `o_cancel` dùng biến `Line` trước khi khai báo → ReferenceError (huỷ phiếu qua API luôn lỗi) | `wh.inventory.js:1688/1697` |
| TB | shipperapp `pickAllOrders` gửi tripId vào hàm cần lineId | `shipperapp/mobile/lib/services/trip_service.dart` |
| TB | Chuyến xe tính % tải nhưng **không chặn vượt tải**; trạng thái ON_ROAD không bao giờ được đặt | `tp.trip.js:608-646` |
| Thấp | FEFO chạy theo vị trí (`loc_from`), không theo cả kho | `inventory-allocator.js:26-37` |
| Thấp | Aspose.Cells có vẻ chạy chế độ đánh giá (không thấy nạp license) | `packages/aspose.cells.node` |

Hai lỗi mức Cao phải sửa trong clone trước go-live, vì XECA Kho vận sẽ phục vụ nhiều chủ hàng.

---

## 5. App tài xế

| Tiêu chí | shipperapp (Lilog) | mb-driver (XECA hiện có) |
|---|---|---|
| Backend | Lilog `/api/v1`, URL hard-code | Backend XECA cũ (vé xe, gửi hàng, trung chuyển) |
| FCM | Không | Có (`firebase_messaging`) |
| Kiểm tra mạng / hàng đợi | Không | Có `connectivity_plus`, `queue`; chưa rõ có hàng đợi bền |
| GPS, checklist, ký nhận | Không | Không chuyên cho luồng này |
| Độ phức tạp | Nhỏ, gọn | Lớn, nhiều domain khác |
| Phụ thuộc thừa | Gọi `bt.saleman/*` (module btnet đã bỏ) | Toàn bộ domain vé |

**Đề xuất: fork shipperapp** thành **app tài xế XECA mới**. Một app dùng chung cho hai nhóm tài xế, phân quyền theo vai trò:
- **Tài xế XECA chặng Hà Nội** (b6–8): nhận việc, nhận hàng tại kho tổng BTCOM có xác nhận của thủ kho, giao ra bến, tạo yêu cầu bàn giao.
- **Tài xế Sao Nghệ** (b4, b9–11, b17–20): chốt lịch, nhận tại bến, chạy xe khách về kho, yêu cầu nhập kho, giao bưu điện.

Việc cần làm:
- Bỏ phần btnet.
- Cấu hình URL theo môi trường.
- Thêm hàng đợi ngoại tuyến bền (lưu cục bộ, thứ tự thời gian, gắn mốc thiết bị và toạ độ).
- Thêm FCM, GPS/geofence, checklist theo dòng, mã bàn giao 6 số, chụp ảnh theo bước.

Có thể tham khảo cách mb-driver dùng FCM và kiểm tra mạng.

Phía server phải hỗ trợ đồng bộ trễ: kiểm tra điều kiện tiên quyết lúc nhận, lưu `client_time`, `server_time`, cờ `late_sync`, và từ chối kèm lý do nếu trạng thái đã đổi (URD 8.1). Cơ chế Idempotency-Key sẵn có dùng được, nhưng hạn 24h phải nâng lên ≥ thời gian ngoại tuyến tối đa.

---

## 6. Rủi ro và điểm cần quyết định

| # | Vấn đề | Đề xuất |
|---|---|---|
| D1 | Bước 5–8 do ai làm, trên hệ thống nào | **Đã chốt 28/09:** vận hành XECA phân công (b5), **tài xế XECA** làm b6–8 trên app XECA mới. BTCOM chỉ tạo yêu cầu. Bàn giao b8→9 là nội bộ trên hệ thống XECA |
| D2 | Chủ sở hữu tồn kho Kho SN | **Đã chốt 28/09:** Lilog BTCOM làm chủ; XECA chỉ chuyển trạng thái và đồng bộ về (mục 2). Cần ghi ADR |
| D3 | Ai chọn lô ở chặng 2? | **Đã chốt 28/09:** BTCOM chọn và giữ lô trên Lilog; Sao Nghệ chỉ ghi lô/hạn dùng khi nhập, và đề xuất đổi lô khi lệch (mục 2) |
| D4 | Nhóm Zalo ba bên | **Đã chốt 28/09:** thông báo đẩy trên app (FCM) + **nhóm Telegram** vận hành (module `telegram` có sẵn). Bỏ Zalo và email; bảng kê đối soát tải từ web (hoặc gửi file vào nhóm Telegram) |
| D5 | Stack clone (Express + Pug) khác chuẩn Fastify/Vue trong rule chung | Chấp nhận kế thừa stack Lilog cho clone (ghi vào CLAUDE.md của repo mới + ADR) |
| D6 | Lệch nhánh với Lilog upstream | Tắt module bằng config, guard `hasModel` PR ngược upstream, định kỳ merge upstream |
| D7 | Đa chủ hàng trong tương lai | Dùng `storer` làm ranh giới tenant; bổ sung test cách ly 100% (mục 4.3) |
| D8 | Lilog BTCOM là hệ thống production của đội khác | Cần đầu mối phía Lilog; hợp đồng API version hoá `/v1`, envelope sự kiện chuẩn |
| D9 | Điểm chuyển trách nhiệm hàng hoá (BTCOM → XECA tại b7 → Sao Nghệ tại b9 → VNPOST tại b18) | **Ngoài phạm vi hệ thống (28/09).** Do hợp đồng các bên quy định. Hệ thống chỉ ghi nhận bằng chứng bàn giao (ai, lúc nào, số lượng, ảnh, toạ độ) tại từng điểm |
| D10 | Xác nhận của thủ kho BTCOM tại b7 | **Đã chốt 28/09:** thủ kho xác nhận trên app của tài xế XECA bằng PIN/OTP gửi qua SMS hoặc chữ ký trên màn hình. Không cấp tài khoản XECA cho BTCOM. Lệch số lượng thì BTCOM duyệt trên Lilog |
| D11 | Tờ khai gửi hàng điện tử (Điều 68 Luật Đường bộ) | **Hệ thống vẫn sinh tờ khai điện tử tại b9** (in giấy khi cơ quan chức năng yêu cầu). Chỉ việc xác định pháp lý bên nào đứng tên “bên vận chuyển” là ngoài phạm vi hệ thống: đưa thành **tham số cấu hình** (mặc định theo URD: bên gửi BTCOM, bên vận chuyển Sao Nghệ, điểm đến Kho SN) |

---

## 7. Ước lượng và phân pha

Cập nhật 28/09 theo các quyết định: Lilog BTCOM làm chủ tồn, fork shipperapp, bỏ nhóm Zalo. Sai số ±30%.

### 7.1. Hai cách làm

- **Truyền thống:** người viết code; đội 3 BE + 1 Mobile + 1 QA.
- **AI làm dev chính:** AI (Claude Code) viết code, test, migration, mẫu in, tài liệu kỹ thuật. Người làm spec, review, quyết định, phối hợp, test thiết bị thật và UAT. Đội gồm:
  - 1 Tech Lead: điều phối AI, review mọi PR, làm đầu mối với Lilog;
  - 1 dev Mobile kèm AI: build, test thiết bị;
  - 1 QA;
  - Arch Lead: review bán thời gian.

Công sức ở cột AI là **công của người** (review, test, phối hợp), không tính giờ máy.

| # | Hạng mục | Truyền thống (tuần-người) | AI làm dev chính (tuần-người) | Hệ số | Phần AI không rút ngắn được |
|---|---|---|---|---|---|
| 1 | Clone, tắt module, guard `hasModel`, baseline migration, dọn role, CLAUDE.md | 2 | 0.5 | 4× | Review diff, chạy thử trên DB sạch |
| 2 | Sửa cách ly kho/chủ hàng + test cách ly 100% | 1.5 | 0.5 | 3× | Review bảo mật |
| 3 | **Test đặc tả (characterization) cho `ship`/`receive`/`hold`/đi đường** — hiện chưa có, phải có trước khi AI sửa lõi kho | 1 | 0.25 | 4× | — |
| 4 | Tích hợp Lilog BTCOM ↔ XECA: hợp đồng API, provider XECA trong Lilog, webhook, giữ lô, `receive` theo lô, đóng chênh lệch, đề xuất đổi lô, đồng bộ sản phẩm. Không còn đồng bộ bước tài xế BTCOM | 4 | 1.75 | 2.3× | Thống nhất với đội Lilog, review trên hệ thống production của đội khác, test E2E giữa 2 hệ |
| 5 | Luồng 20 bước trên XECA, **gồm cả b5–8 của tài xế XECA** và xác nhận thủ kho BTCOM tại b7: state machine, bàn giao, checklist, SLA, trả hàng (không còn sổ tồn riêng) | 5 | 1.75 | 2.9× | Review nghiệp vụ theo URD |
| 6 | Web vận hành Sao Nghệ, màn theo dõi XECA, mẫu phiếu giao / tờ khai | 3 | 1.25 | 2.4× | Khớp mẫu BTCOM–VNPOST, chỉnh theo góp ý người dùng |
| 7 | Thông báo: FCM + nhóm Telegram, nhắc lại sau 5 phút, người dự phòng sau 15 phút (không email) | 1.25 | 0.5 | 2.5× | Tạo project Firebase, bot và nhóm Telegram, cấp khoá |
| 8 | Bảng kê đối soát, chuyển ảnh sang MinIO | 1.5 | 0.5 | 3× | Đối chiếu số liệu với BTCOM |
| 9 | App tài xế trực tuyến (fork shipperapp) | 3 | 1.5 | 2× | Test trên máy thật Android/iOS, build, phát hành |
| 10 | App ngoại tuyến/mạng yếu + đồng bộ trễ phía server | 3.5 | 2 | 1.8× | Thử thực địa (bến xe, đường QL1, kho), mất mạng giả lập |
| 11 | QA, staging, UAT, go-live, đào tạo | 2.75 | 2.5 | 1.1× | Gần như toàn bộ là việc người |
| | **Tổng** | **~28** | **~13** | **~2.1×** | |

### 7.2. Thời gian lịch khi AI làm dev chính

| Giai đoạn | Nội dung | Tuần |
|---|---|---|
| 0 | Viết ADR; spec kỹ thuật + hợp đồng API (AI soạn, người duyệt) | 1 |
| Pha 1 | Hạng mục 1–9: clone, tích hợp, luồng 20 bước, web, app trực tuyến | 3 |
| Pha 2 | Hạng mục 10: ngoại tuyến + thử thực địa; bảng kê | 1.5 |
| UAT + pilot | UAT với BTCOM, Sao Nghệ; chạy thật 1 tuyến | 1–1.5 |
| **Tổng** | | **~6.5–7 tuần** (truyền thống: ~9–10 tuần) |

### 7.3. Vì sao chỉ nhanh khoảng 2 lần, không phải 4–5 lần

- **Điểm nghẽn là người.** Mỗi PR cần Arch Lead duyệt, nên thông lượng review quyết định tốc độ. Cần chia PR nhỏ theo hạng mục và giữ lịch review cố định mỗi ngày.
- **Phụ thuộc bên ngoài:**
  - Đội Lilog BTCOM phải duyệt và deploy phần sửa phía Lilog. Đây là rủi ro tiến độ lớn nhất.
  - Firebase, Telegram, SMTP, tài khoản store.
  - Lịch UAT của BTCOM và Sao Nghệ.
- **Kiểm chứng trên thực địa:** ngoại tuyến, GPS/geofence 500 m, chụp ảnh khi mạng yếu chỉ kiểm được trên máy thật tại bến và kho. AI không làm thay được.
- **Codebase cũ:** Lilog dùng Express + Pug với ORM tự viết, file lõi `wh.inventory.js` dài 2.730 dòng, chưa có test cho `ship`/`receive`. AI sửa code ở đây an toàn **chỉ khi** có test đặc tả trước (hạng mục 3) và một CLAUDE.md mô tả quy ước của repo.

### 7.4. Điều kiện để giữ được tiến độ AI

1. Spec kỹ thuật và hợp đồng API được duyệt trước khi code (rule “Spec trước khi code”).
2. Đầu mối Lilog BTCOM cam kết thời gian review và deploy (≤ 2 ngày/PR).
3. Có môi trường staging cho cả Lilog BTCOM và XECA Kho vận, với dữ liệu mẫu (kho, sản phẩm, lô).
4. Có sẵn máy test Android + iOS và 1 tài xế Sao Nghệ tham gia thử thực địa ở pha 2.
5. Mỗi PR có test đi kèm; CI chạy `npm test` + lint.

## 8. Đề xuất chỉnh URD (chưa áp dụng — chờ duyệt)

1. **Mục 1.3, 1.4, 2 — hai hệ thống.**
   - Thay “Nền tảng quản trị (Lilog) mà BTCOM, Sao Nghệ và XECA được cấp tài khoản” bằng: *Lilog BTCOM* (chỉ BTCOM) và *XECA Kho vận* (Sao Nghệ, XECA).
   - Bỏ nguyên tắc “BTCOM cấp quyền quản trị kho Sao Nghệ cho XECA”.
   - Bổ sung thuật ngữ *phiếu xuất kho*, *vận đơn*, *đồng bộ trạng thái*.
2. **Đơn giao kho / Lệnh giao bưu điện** được định nghĩa lại:
   - Đơn giao kho = phiếu chuyển kho HN→SN + vận đơn chặng 1.
   - Lệnh giao bưu điện = phiếu xuất từ Kho SN + vận đơn chặng 2.
3. **Bước 1, 14:** thao tác là “tạo phiếu xuất kho, tạo vận đơn, chọn đơn vị vận chuyển XECA, phát hành”.
4. **Bước 2:** “Lilog BTCOM đẩy vận đơn sang XECA Kho vận qua API”, thay cho đẩy nội bộ.
5. **Vai trò và bước 5–8 (đã chốt D1):**
   - Đổi “Tài xế nội bộ BTCOM” thành **“Tài xế XECA”**. Bước 5 do **Vận hành XECA** làm, không phải Vận hành BTCOM. Bước 6–8 làm trên **app tài xế XECA**.
   - Bỏ quyết định mục 10 “Dùng ứng dụng tài xế sẵn có của Lilog” và nguyên tắc 1.3 về kết nối dữ liệu bước 6–8.
   - Mục 2 thêm vai trò **Vận hành XECA** (phân công, theo dõi, xử lý cảnh báo) và **Thủ kho BTCOM** (xác nhận giao hàng tại b7). XECA không còn là bên “không thao tác trong luồng”.
6. **Trách nhiệm pháp lý (D9 — ngoài phạm vi hệ thống) và tờ khai gửi hàng (D11):**
   - Mục 1.3: bỏ câu “Trách nhiệm hàng hoá chuyển giao đúng tại thời điểm xác nhận…”; thay bằng “hệ thống ghi nhận bằng chứng bàn giao tại b7, b9, b18; trách nhiệm do hợp đồng các bên quy định”.
   - Mục 9: bỏ cột “Bên chịu trách nhiệm”, hoặc ghi “theo hợp đồng”.
   - Bước 9, mục 6.6, 10: **giữ** yêu cầu sinh Tờ khai gửi hàng điện tử; ghi rõ thông tin bên gửi/bên vận chuyển lấy từ cấu hình theo hợp đồng, hệ thống không quyết định.
7. **Phạm vi BTCOM:** chỉ còn b1 và b14 (tạo yêu cầu), cùng duyệt chênh lệch và đổi lô; nhận thông báo b7, b9, b13, b17, b19.
8. **Bước 7, 12, 17:** công cụ là XECA Kho vận. Thêm kết quả “đồng bộ về Lilog BTCOM (b7: xuất phiếu chuyển kho theo số thực nhận; b12: nhận phiếu chuyển kho, tạo lô; b17: xuất phiếu theo lô BTCOM đã giữ)”.
9. **Bước 13:** thông báo đi kèm việc cập nhật tồn Kho SN trên Lilog BTCOM.
10. **Mục 5:** thêm cột ánh xạ trạng thái Lilog (phiếu kho / vận đơn) ↔ trạng thái XECA.
11. **Mục mới “Tích hợp hệ thống”:**
   - Danh sách sự kiện hai chiều, envelope chuẩn, idempotency, thử lại, DLQ.
   - Độ trễ đồng bộ mục tiêu; đối soát hằng ngày trạng thái vận đơn XECA ↔ phiếu kho Lilog để phát hiện sự kiện gửi lỗi (không còn đối soát hai sổ tồn).
12. **Mục 1.3, 6.6, 8.2, 10 — kênh thông báo (D4):** thay “thông báo đẩy + nhóm Zalo; email cho b13 và bảng kê” bằng “thông báo đẩy trên app + nhóm Telegram vận hành”; bảng kê đối soát tải từ web.
13. **Lỗi nhất quán hiện có trong URD:**
    - Mã tài liệu ghi v1.0 nhưng phiên bản là 1.2.
    - Mục 1.2 vẫn ghi “bàn giao biên bản giấy” sau khi đã bỏ quy trình giấy (chỉ còn phiếu giao VNPOST).
    - Mục 8.2 nhắc “người dự phòng (danh sách tại mục 2)” nhưng mục 2 không có danh sách.
    - Mục 5.1 thiếu trạng thái “Từ chối tại bến” và luồng tách “đơn trả về” (bước 9).
    - Bước 18 trả hàng chưa có trạng thái tương ứng ở mục 5.2.

---

## 9. Bước tiếp theo

1. Các quyết định D1–D4, D9–D11 đã chốt (28/09) → cập nhật URD theo mục 8.
2. Viết ADR: Lilog BTCOM làm chủ tồn Kho SN (đã chốt), stack clone, tích hợp Lilog BTCOM ↔ XECA.
3. Làm việc với đầu mối Lilog BTCOM về phần sửa phía Lilog (provider XECA, webhook).
4. Cập nhật URD theo mục 8, rồi viết spec kỹ thuật (hợp đồng API, state machine chi tiết).
5. Khởi tạo repo `xeca-khovan` từ Lilog (git fork giữ remote upstream), viết CLAUDE.md.
