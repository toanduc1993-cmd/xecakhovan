# Hướng dẫn: phát triển và test gói `integ-xeca` ở máy

Dành cho team XECA. Mục tiêu: sửa gói `@liberico-ai/integ-xeca` (module tích hợp phía Lilog BTCOM) và chạy thử **trọn luồng hai chiều** với XECA Kho vận ngay trên máy mình, không cần mã nguồn Lilog, không đụng DB dùng chung.

Căn cứ: `docs/xeca/spec/SPEC-integ-xeca-tach-goi.md` §4.8. Nghiệm thu cuối cùng vẫn trên LAB (mục 9).

## 1. Mô hình

`xeca-khovan` là bản clone của Lilog, có cùng lõi, module kho (`warehouse`) và vận chuyển (`transport`). Vì vậy cùng một mã nguồn chạy được **2 tiến trình**:

| Tiến trình | Vai trò | Config | Cổng | DB (docker `xk-pg`) | Redis |
|---|---|---|---|---|---|
| XECA Kho vận | như thường ngày | `config/xeca-test.js` | 3413 | `xeca_khovan_test` | `xk-redis` (6392) |
| **Lilog giả lập** | thay cho Lilog BTCOM: nạp gói `integ-xeca` + kho + vận chuyển | `config/lilog-sim.js` | 3417 | `lilog_sim_test` | `xk-redis-sim` (6393) |

Hai tiến trình nói chuyện với nhau qua HTTP thật, giống trên LAB:
- **Lilog → XECA:** `POST /api/v2/kv.request/ingest`, tờ khai, tra tồn — qua Service Provider `xeca-khovan` trên Lilog giả lập.
- **XECA → Lilog:** `POST /integ/xeca/xeca-khovan/events` (Bearer = `webhookToken`) — qua provider `xeca-lilog-btcom` trên XECA, `mode: http`.

> **Không** trỏ bất kỳ config nào ở đây vào `db.lab.liberico.com.vn`. Các script trong hướng dẫn tự từ chối chạy nếu DB không phải local và tên không kết thúc bằng `_test`.

## 2. Chuẩn bị

- Node 22, Docker, `git`.
- Mã nguồn `xeca-khovan` (nhánh `main`) — đã có `npm install`.
- Quyền đọc repo của gói `integ-xeca` (repo riêng của team XECA).

```bash
cd xeca-khovan
docker compose -f scripts/xk/docker-compose.dev.yml up -d      # xk-pg (5442), xk-redis (6392), xk-redis-sim (6393)
```

Mật khẩu DB mặc định của `xk-pg` là `xk_dev_only` (biến `XK_PG_PASSWORD` nếu đã đổi).

## 3. Đặt gói vào `packages/integ-xeca`

Gói phải nằm **bên trong** thư mục `xeca-khovan` (Node tìm `template-core` và thư viện theo đường dẫn thật của file — gói ở ngoài sẽ không thấy `node_modules` của host). `packages/integ-xeca/` đã có trong `.gitignore` của `xeca-khovan`.

```bash
git clone <repo integ-xeca> packages/integ-xeca
scripts/lilog-sim.sh link          # node_modules/@liberico-ai/integ-xeca -> packages/integ-xeca
```

> Mỗi lần chạy `npm install` trong `xeca-khovan`, npm xoá liên kết này — chạy lại `scripts/lilog-sim.sh link`.

## 4. Config

```bash
cp config/lilog-sim.template.js config/lilog-sim.js
cp config/xeca-test.template.js config/xeca-test.js
# sửa 'ĐỔI_MẬT_KHẨU' trong cả hai file thành mật khẩu xk-pg
scripts/lilog-sim.sh check
```

`check` kiểm: DB local + `_test`, Redis riêng, cookie phiên khác `xk.sid`, gói đã đặt đúng chỗ và lõi nạp được. Hai file config này không commit (đã có trong `.gitignore`).

## 5. Dựng DB (một lần)

**Phía XECA:**
```bash
SA_CONFIG=xeca-test scripts/xk/setup-db.sh                         # bảng + migration kv_*
SA_CONFIG=xeca-test node scripts/xk/demo.js --password 'Demo@Sim2026' --reset
```
`demo.js` tạo mỗi role một tài khoản `demo.*` (cùng mật khẩu): `demo.lilog` (tích hợp), `demo.vanhanh-xeca`, `demo.vanhanh-doitac`, `demo.taixe-xeca`, `demo.taixe-doitac`, `demo.quantri`…

**Phía Lilog giả lập:**
```bash
scripts/lilog-sim.sh init-db               # tạo lilog_sim_test, bảng, install module, admin / Admin@Sim2026
scripts/lilog-sim.sh seed                  # dữ liệu mẫu (bên dưới)
scripts/lilog-sim.sh setup-xeca --hn HN --sn-code SN --sn-location SN-01 --partner 'Sao Nghệ' --apply
```

`seed` tạo (chạy lại không trùng):

| Dữ liệu | Giá trị |
|---|---|
| Chủ hàng | `BTCOM` |
| Sản phẩm | `GAO25` "Gạo 25kg", đơn vị `BAO`, **25 kg/bao** (XECA bắt buộc khối lượng) |
| Kho nguồn | `HN` "Kho tổng HN", vị trí `HN-01`, có địa chỉ + toạ độ |
| Kho trung chuyển | `SN` "Kho Nghi Lộc - Sao Nghệ", vị trí `SN-01`, có địa chỉ + toạ độ |
| Tồn ban đầu tại `HN-01` | lô 1: 60 bao HSD 31/03/2027 · lô 2: 40 bao HSD 30/06/2027 |
| Điểm nhận chặng 2 | khách `BDVINH` "Bưu điện TP Vinh" |

`setup-xeca` (script của gói) tạo hub XECA cho kho `SN`, đơn vị vận chuyển XECA (provider `xeca`), tài khoản dịch vụ `svc-xeca`, setting `integ.xeca.*`.

## 6. Nối hai bên

```bash
scripts/lilog-sim.sh connect demo.lilog 'Demo@Sim2026'
```

Sinh `webhookToken` ngẫu nhiên rồi ghi provider ở **cả hai** DB (cấu hình được mã hoá bằng secret của từng bên):
- Lilog giả lập: `xeca-khovan` → `http://127.0.0.1:3413`, tài khoản `demo.lilog`;
- XECA: `xeca-lilog-btcom` → `mode: http`, `http://127.0.0.1:3417/integ/xeca/xeca-khovan/events`.

Đổi tài khoản / chạy lại lúc nào cũng được.

## 7. Chạy

Hai terminal:
```bash
SA_CONFIG=xeca-test node app.js            # XECA     http://localhost:3413
scripts/lilog-sim.sh start                 # Lilog giả lập http://localhost:3417 (admin / Admin@Sim2026)
```

Đang sửa gói thì cho tự nạp lại: `SA_CONFIG=lilog-sim npx supervisor -w modules,core,packages/integ-xeca app.js`.

Kiểm tra nhanh (cả hai đang chạy):
```bash
scripts/lilog-sim.sh smoke
```
Tạo một yêu cầu chặng 1 (10 bao HN → SN) qua HTTP như người dùng, chờ worker gửi và kiểm XECA đã có `kv_request`. In `ĐẠT` là môi trường đúng.

## 8. Kịch bản test chặng 1 (b1 → b12)

Đã chạy thử trọn kịch bản này ngày 26/11/2026. Làm trên giao diện (Lilog giả lập: `http://localhost:3417`, XECA web: `http://localhost:3413`, app tài xế trỏ vào `http://<IP máy>:3413`).

**Cấu hình một lần sau yêu cầu đầu tiên** (kho `SN` chỉ có bên XECA sau khi XECA nhận yêu cầu đầu tiên):
- `SA_CONFIG=xeca-test node scripts/xk/demo.js --password 'Demo@Sim2026' --hub SN` — gán vận hành đối tác + tài xế đối tác demo vào kho `SN`.
- XECA web, `demo.quantri` → *Kho trung chuyển* → `SN`: điền **bên nhận** (tên, địa chỉ, số CCCD/MST, điện thoại), **nhà xe**, **tuyến**. Thiếu thì *In tờ khai* báo "thiếu số định danh / điện thoại".

| Bước | Ai | Ở đâu | Làm gì | Kết quả phía Lilog giả lập |
|---|---|---|---|---|
| b1 | `admin` | Lilog: Vận chuyển → XECA → *Tạo yêu cầu XECA* | Chặng 1, kho HN, hub SN, GAO25 × 10 | Phiếu CK + vận đơn VD Sẵn sàng; *Vận đơn gửi XECA* có mã KV1 |
| b3 | `demo.vanhanh-doitac` | XECA web | Xác nhận, chọn tài xế đối tác `demo.taixe-doitac` | sự kiện `accepted` → trạng thái `confirmed` |
| b4 | `demo.taixe-doitac` | app | Xếp lịch nhận — chỉ cần chọn ngày giờ (từ 20/12/2026 bỏ điều kiện 4 giờ) | — |
| b5 | `demo.vanhanh-xeca` | XECA web | Gán tài xế XECA `demo.taixe-xeca`, giờ đến trước giờ nhận; vận hành đối tác đặt người nhận tại bến | — |
| b6 | `demo.taixe-xeca` | app | Nhận việc | — |
| b7 (Lilog) | `admin` | Lilog: *Vận đơn gửi XECA* | **Xuất kho XECA** (FEFO), rồi **In tờ khai** | Phiếu CK *Đã xuất kho*, tồn HN-01 lô HSD gần nhất giảm 10; tờ khai `TK-KV1-…` (PDF) |
| b7 | `demo.taixe-xeca` | app | Nhận hàng (ảnh hàng + ảnh tờ khai) | `picked_up` |
| b8 | `demo.taixe-xeca` | app | Bàn giao tại bến (ngoài vùng bến thì "yêu cầu bàn giao" kèm lý do); app hiện **mã bàn giao 6 số** | — |
| b9 | `demo.taixe-doitac` | app | Nhận bàn giao, nhập mã | `handed_over` |
| b10–b11 | `demo.taixe-doitac` | app | Bắt đầu vận chuyển → đến kho (ngoài vùng thì "yêu cầu nhập kho") | — |
| b12 | `demo.vanhanh-doitac` | XECA web | Nhập kho | `stocked_in` → phiếu CK *Hoàn thành*, **SN-01 có 10 bao giữ đúng lô gốc** (HSD 31/03/2027) |

Xem kết quả phía Lilog giả lập: *Vận chuyển → XECA → Vận đơn gửi XECA* (trạng thái XECA, lỗi gần nhất, nút Gửi lại); *Kho* → tồn theo vị trí `HN-01` / `SN-01`.

**Lưu ý đã gặp khi chạy thử:**
- *Xuất kho XECA* **trước b6**: Lilog vẫn xuất kho, nhưng XECA từ chối báo xuất (`BÁO XUẤT KHO: LOCKED`). Sau b6 bấm **Gửi lại** (không bấm lại *Xuất kho XECA* — sẽ báo `ALREADY_SHIPPED`, không xuất thêm).
- Đăng nhập bị giới hạn 10 lần / 15 phút mỗi IP. Script tự động gọi API nhiều lần thì giữ cookie phiên, đừng đăng nhập lại mỗi lệnh. Bị chặn thì khởi động lại tiến trình (bộ đếm trong bộ nhớ).

## 9. Chặng 2 (b14 → b20) — làm tay

Chưa có script; làm trên giao diện sau khi chặng 1 đã nhập kho `SN`:
1. Lilog giả lập: tạo **phiếu xuất kho** từ kho `SN` cho khách `BDVINH`, sản phẩm GAO25.
2. *Tạo yêu cầu XECA* → chặng 2 → chọn phiếu xuất đó (b14): gói giữ lô FEFO tại `SN-01`, chuyển Sẵn sàng.
3. XECA: b15–b20 như quy trình (xác nhận, tài xế đối tác xuất đúng lô, giao bưu điện).
4. Kiểm: `shipped` → Lilog xuất đúng lô đã giữ; `delivered` giao thiếu → phiếu nhập trả nháp `XECA-TRA-…`; `completed`.

## 10. Phát triển gói

- Sửa code trong `packages/integ-xeca/` (repo git của team XECA), commit/PR ở repo đó.
- Unit test trong host này: `scripts/lilog-sim.sh test` (= `node --test packages/integ-xeca/test/*.js`).
- **Không `require` ra ngoài gói.** Module khác của Lilog lấy qua `require('template-core').modules.get('transport')` — lúc chạy, không lúc require file. Xem README của gói.
- Bảng mới / đổi bảng: model của gói + file migration trong `packages/integ-xeca/migrations/`. Ở máy, `scripts/lilog-sim.sh init-db` (chạy lại được) đồng bộ bảng theo model.
- Cần thay đổi **ngoài gói** (`warehouse`, `transport` — vd method kho mới): gửi yêu cầu đội Lilog. Đội Lilog làm trên Lilog rồi đưa cùng thay đổi sang `xeca-khovan` để giả lập vẫn khớp (SPEC §7.3).
- Bên nào sửa code thì bên đó cập nhật HDSD (`HDSD_Lilog_BTCOM_Module_XECA` cho phần gói).

## 11. Phát hành → LAB → prod

1. Tăng `version` trong `package.json` của gói, ghi `CHANGELOG.md`.
2. Tag `vX.Y.Z-rc.N`, báo Maintainer Lilog → Lilog đưa lên LAB (`https://btnet-core.lab.liberico.com.vn`). Kiểm `GET /version` → `modules["integ-xeca"]` đúng tag/commit.
3. Test lại trên LAB (Lilog thật + XECA LAB). **Test đạt ở máy chưa phải nghiệm thu**: `warehouse` / `transport` của `xeca-khovan` có thể cũ hơn Lilog.
4. Đạt → tag `vX.Y.Z` cùng commit → Maintainer Lilog đưa lên prod.

## 12. Làm lại từ đầu / lỗi thường gặp

| Hiện tượng | Xử lý |
|---|---|
| `check`: lõi không nạp được gói | Chưa `link`, hoặc vừa `npm install` — `scripts/lilog-sim.sh link` |
| Tạo yêu cầu: `PAYLOAD_INVALID … thiếu khối lượng (kg)` | Sản phẩm thiếu `weight` — chạy lại `seed`, hoặc sửa sản phẩm |
| Giả lập trả HTTP 500 cho sự kiện cũ khi vừa `connect` | Outbox của `xeca_khovan_test` còn sự kiện của dữ liệu test cũ (không có trong DB giả lập). Bỏ qua; hoặc dùng DB XECA sạch |
| `In tờ khai`: thiếu số định danh / điện thoại người nhận | Điền bên nhận của kho `SN` trên XECA web (*Kho trung chuyển*) |
| `b4`: giờ nhận không hợp lệ | Giờ nhận phải sau thời điểm chốt ≥ 4 giờ |
| Hai tiến trình nhận nhầm sự kiện | Hai config đang dùng chung Redis — giả lập phải là 6393 |
| Làm lại DB giả lập | `docker exec xk-pg dropdb -U xk lilog_sim_test` rồi `init-db` → `seed` → `setup-xeca` → `connect` |
