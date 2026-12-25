# Ghi chú phát hành — nhóm Zalo vận hành (ycbs03.2)

**Ngày soạn:** 22/12/2026 · **Trạng thái:** đã gắn nhãn chính thức `ycbs03.2` (24/12/2026). Mã giống hệt nhãn thử `ycbs03.2-rc.1` (922321d5), chỉ khác tài liệu. Thử trên lab 24/12/2026 đạt (mục 8): 12 tin tới nhóm "Test bot zalo", anh Toàn xác nhận nội dung đúng; lab để ở trạng thái tắt.
**Người quyết định:** anh Toàn (phụ trách sản phẩm XECA).
Đặc tả đầy đủ: [SPEC-zalo-bot-nhom.md](SPEC-zalo-bot-nhom.md).

| Thành phần | Nhánh | Đặt trên | Nhãn thử (lấy nhãn này lên lab) | Nhãn chính thức |
|---|---|---|---|---|
| XECA Kho vận (kho `xecakhovan`) | `tinh-nang/zalo-bot` | nhãn chính thức `ycbs03.1` | `ycbs03.2-rc.1` (gắn 22/12/2026, 922321d5) | `ycbs03.2` (gắn 24/12/2026) |
| Gói tích hợp Lilog (kho `integ-XECA`) | — | — | **không đổi**, giữ `v2.1.2` | — |
| Ứng dụng tài xế (kho `App-drive`) | — | — | **không đổi**, giữ `v1.1.2` | — |

> **Nhóm Zalo là tính năng thử nghiệm của Zalo.** Zalo ghi nhóm của bot là *Beta / đang thử nghiệm nội bộ*. Zalo có thể đổi hoặc ngừng
> tính năng này. Nhóm Telegram vận hành và thông báo đẩy trên ứng dụng tài xế vẫn là kênh chính; nhóm Zalo chỉ gửi **thêm**.

## 1. Bản này làm gì

XECA gửi thêm thông báo vận hành vào **một** nhóm Zalo chung, qua bot Zalo "Bot XECA kho vận". Mặc định **tắt**; lên bản này mà chưa bật thì
hệ thống chạy y như `ycbs03.1`.

Khi bật, chế độ mặc định **"Cơ bản"** chỉ gửi hai loại tin, mẫu ngắn, không có họ tên hay số điện thoại người nhận:

- **Yêu cầu mới / yêu cầu SỬA từ BTCOM** (chặng 1 và chặng 2): mã, tuyến kho → kho (chặng 2: tên và địa chỉ bưu điện), số kiện hoặc số lượng,
  khối lượng, ngày cần đi.
- **Xác nhận của đối tác kho trung chuyển**, mỗi tin một dòng kèm giờ Việt Nam: đã nhận hàng tại bến, đã nhập kho (kèm "có chênh lệch" nếu
  có), đã giao bưu điện; và từ chối yêu cầu, giao bưu điện không được, trả hàng về kho.

Hai chế độ khác chọn được trên màn Quản trị: "Chỉ tin quan trọng" và "Mọi tin như nhóm Telegram vận hành" (SPEC mục 7).

Không đổi gì ở luồng đơn, Lilog, ứng dụng tài xế, nhóm Telegram hay thông báo đẩy. Lỗi của Zalo không làm gửi lặp hay gửi thiếu Telegram.
Bản chính thức hiện **không cấu hình Telegram**: bản này đã thử đúng tình trạng đó — tin Zalo vẫn gửi đủ, cảnh báo Quản trị vẫn tới qua
chuông trên trang web.

## 2. Thay đổi kỹ thuật

| Hạng mục | Nội dung |
|---|---|
| Bảng mới | `kv_zalo_usage` — số tin Zalo đã gửi / lỗi mỗi tháng (giờ Việt Nam). Một bảng, không sửa bảng nào khác |
| Thiết lập mới (module tự tạo khi khởi động) | `xeca-khovan.zalo.enabled` = `false` · `xeca-khovan.zalo.ops_group` = `-` · `xeca-khovan.zalo.ops_events` = `basic` · `xeca-khovan.zalo.provider` = `xeca-zalo-bot` |
| Service Provider mới (module tự tạo) | `xeca-zalo-bot`, `mode: log` (chỉ ghi log, không gửi Zalo) |
| Màn Quản trị | XECA Kho vận → **Bảng giá, ngày lễ, nhóm BTCOM** → khung **"Nhóm Zalo vận hành"** (chỉ hiện với quyền Quản trị) |
| Lệnh thiết lập | `scripts/xk/zalo-thiet-lap.js` (`kiem`, `bang`, `ma-bot`, `nhom`, `bat`, `tat`, `gui-thu`) — SPEC mục 10 |
| Migration | Không có |

## 3. Triển khai (lab trước, đạt rồi mới lên chính thức)

1. Lên mã XECA nhãn `ycbs03.2-rc.1` (chính thức: `ycbs03.2`). Gói Lilog và ứng dụng giữ nguyên.
2. Tạo bảng — **chỉ đúng model này**, xem trước rồi chạy thật:

   ```
   node scripts/xk/zalo-thiet-lap.js bang --dryrun    # phải chỉ có: CREATE TABLE kv_zalo_usage + 1 chỉ mục, "Không có lệnh nào làm mất dữ liệu"
   node scripts/xk/zalo-thiet-lap.js bang
   ```

   Lệnh này gọi `node scripts/setup.js db --sync -m kv.zalo.usage`. **Không** chạy `db --sync` cả hệ hay `-M xeca-khovan` cho việc này.
   Quên tạo bảng thì vẫn gửi được, chỉ không đếm; màn Quản trị báo "chưa có bảng kv_zalo_usage".
3. Khởi động lại máy chủ XECA. Nhật ký có dòng `TỔNG KẾT KHỞI ĐỘNG XECA Kho vận: ĐẠT`. Kiểm:
   `node scripts/xk/zalo-thiet-lap.js kiem` — có bảng, có 4 thiết lập (`enabled = false`), provider `mode=log`.

Tới đây chưa có gì gửi sang Zalo.

## 4. Các bước cho Quản trị (bật nhóm Zalo)

Chuẩn bị: bot "Bot XECA kho vận" đã ở trong nhóm Zalo vận hành (thêm bằng đường dẫn mời — SPEC mục 5) và đã biết **chat.id** của nhóm
(dạng `zgr-…`, lấy bằng `node scripts/xk/zalo-bot-thu.js nhom` — SPEC mục 6). Nhóm thử hiện có: "Test bot zalo", chat.id
`zgr-c4267cfa93947aca2385`.

1. **Đặt mã bot.** System → Settings → **Service Providers** → `xeca-zalo-bot` → sửa cấu hình: `mode` = `bot`, `token` = mã bot; giữ nguyên
   các khoá khác. Lưu, bấm **Test** — đúng là `Ok — bot Bot XECA kho vận (BASIC)`. Có hiệu lực ngay, **không cần khởi động lại**.
2. **Nhập nhóm.** XECA Kho vận → Bảng giá, ngày lễ, nhóm BTCOM → khung **Nhóm Zalo vận hành**: ô **chat.id nhóm Zalo** = chat.id ở trên.
3. **Chọn loại tin:** **"Cơ bản: yêu cầu mới / sửa từ BTCOM và xác nhận của đối tác (mẫu ngắn)"**. Bấm **Lưu**.
4. Bấm **Gửi tin thử** — trong nhóm Zalo phải có tin "[XECA Kho vận] Tin thử nhóm Zalo vận hành — …". Khung hiện trạng thái bot (tên, gói
   BASIC) và số tin tháng này.
5. **Bật:** đánh dấu **"Gửi thông báo vào nhóm Zalo"**, bấm **Lưu**.

Làm bằng dòng lệnh thay cho giao diện (cùng kết quả; lệnh ghi phải có `--xac-nhan <tên CSDL>` để không ghi nhầm máy; mã bot chỉ đọc từ
biến môi trường, không in ra):

```
export ZALO_BOT_TOKEN='…'                         # người giữ mã tự gõ
node scripts/xk/zalo-thiet-lap.js ma-bot --xac-nhan <tên CSDL>
node scripts/xk/zalo-thiet-lap.js nhom zgr-… --loai basic --xac-nhan <tên CSDL>
node scripts/xk/zalo-thiet-lap.js gui-thu --xac-nhan <tên CSDL>
node scripts/xk/zalo-thiet-lap.js bat --xac-nhan <tên CSDL>
```

## 5. Quay lui

Bỏ đánh dấu **"Gửi thông báo vào nhóm Zalo"** → **Lưu** (hoặc `node scripts/xk/zalo-thiet-lap.js tat --xac-nhan <tên CSDL>`). Có hiệu lực ở
tin kế tiếp: không còn tin nào sang Zalo, mọi thứ khác như `ycbs03.1`. Không cần gỡ bảng, thiết lập hay provider; không cần hạ mã.
(Chưa thử hạ mã về `ycbs03.1` khi đã có bảng và provider của bản này; cách quay lui đề xuất là tắt thiết lập.)

## 6. Hạn mức và lỗi

- Bot gói **Basic: 3.000 tin/tháng** (theo bảng gói trên trang Zalo Bot, đọc 22/12/2026). Ngày đặt lại hạn mức và cách nâng hạn mức:
  **chưa xác định** (gói Pro "sắp ra mắt"). Tin dài hơn 2.000 ký tự được tách, mỗi đoạn tính một tin.
- Số tin tháng này hiện trên khung Nhóm Zalo vận hành ("x / 3.000").
- Hết hạn mức (Zalo báo 429): không gửi lại; Quản trị nhận cảnh báo qua chuông web (và nhóm Telegram nếu có) **một lần mỗi ngày**.
- Mã bot sai hoặc đã đặt lại (401): không gửi lại; Quản trị nhận cảnh báo "Mã bot Zalo sai hoặc đã đặt lại". Cập nhật mã ở bước 4.1.
- Lỗi tạm thời của Zalo (403, 408, 503, lỗi mạng): gửi lại giãn cách tăng dần, chỉ job Zalo chạy lại.

## 7. Kiểm thử đã làm

- Bộ kiểm thử module trên nhánh (đã đặt lên `ycbs03.1`): 445 kiểm thử, đạt 437; 6 lỗi do môi trường máy phát triển (bộ in Aspose, thiếu
  `config/dev.js`), trùng từng tên với 6 lỗi khi chạy trên đúng nhãn `ycbs03.1` (395 / 387). 50 kiểm thử Zalo đạt cả 50, gồm: đổi mã bot /
  mode có hiệu lực không cần khởi động lại; Telegram không cấu hình thì tin Zalo vẫn đủ và cảnh báo Quản trị vẫn tới qua web. Lint đạt.
- Cặp bản thử ở máy, máy chủ Zalo giả: chặng 1 trọn vòng tới nhập kho, chặng 2 tới giao bưu điện, đối tác từ chối, giao không được — 10 tin
  đúng mẫu, đúng thứ tự, bộ đếm khớp; tắt thiết lập thì Zalo 0 tin, Telegram không ảnh hưởng (SPEC 14.1).
- Bot thật, nhóm "Test bot zalo": 9 tin mẫu "Cơ bản" + tin thử tới nhóm. Trên cặp không có Telegram: lưu mã bằng lệnh thiết lập khi máy chủ
  đang chạy → Gửi tin thử tới nhóm ngay, không khởi động lại; đơn bị từ chối → tin tới nhóm; mã sai → chuông web cho 4 tài khoản Quản trị
  (SPEC 14.2).

## 8. Việc cần thử trên lab với `ycbs03.2-rc.1`

1. Mục 3 (bảng, khởi động, `kiem`), rồi mục 4 với nhóm "Test bot zalo".
2. Một đơn chặng 1 tới nhập kho và một đơn chặng 2 tới giao bưu điện: nhóm nhận đúng các tin "Cơ bản", số đếm trên màn Quản trị khớp.
3. Tắt thiết lập (mục 5): không còn tin Zalo.
