# Ghi chú phát hành — tin tổng hợp Zalo 12:00 hằng ngày (ycbs03.3)

**Ngày soạn:** 25/12/2026.
**Trạng thái:** đã gắn nhãn chính thức `ycbs03.3` (25/12/2026). Mã giống hệt nhãn thử `ycbs03.3-rc.1` (89d6abe1), chỉ khác tài
liệu. **CHƯA thử trên lab**: anh Toàn quyết ngày 25/12/2026 bỏ bước thử lab, đưa thẳng lên chính thức.
**Người quyết định:** anh Toàn (phụ trách sản phẩm XECA).
**Đặc tả:** [SPEC-zalo-bot-nhom.md](SPEC-zalo-bot-nhom.md), mục 7a (tên bưu điện) và 7b (tin tổng hợp).

| Thành phần | Nhánh | Đặt trên | Nhãn thử | Nhãn chính thức |
|---|---|---|---|---|
| XECA Kho vận (kho `xecakhovan`) | `tinh-nang/zalo-tong-hop-ngay` | nhãn chính thức `ycbs03.2` | `ycbs03.3-rc.1` (gắn 25/12/2026, 89d6abe1) | `ycbs03.3` (gắn 25/12/2026) |
| Gói tích hợp Lilog (kho `integ-XECA`) | — | — | **không đổi**, giữ `v2.1.2` | — |
| Ứng dụng tài xế (kho `App-drive`) | — | — | **không đổi** | — |

## 1. Bản này làm gì

1. **Tin tổng hợp "Đơn chưa xong".** Mỗi ngày đúng 12:00 giờ Việt Nam, kể cả chủ nhật và ngày lễ, gửi **một** tin vào nhóm Zalo
   vận hành. Tin có bốn mục đếm theo trạng thái hiện tại:
   1. XECA chưa giao ra bến;
   2. <đối tác> chưa nhận tại bến;
   3. Đã nhận ở bến, chưa nhập kho;
   4. Chưa giao bưu điện.

   Mỗi mục ghi số đơn, tổng kg và 5 số cuối của mã đơn. Cuối tin có dòng "Khác" khi có đơn chờ xác nhận, bị từ chối tại bến, hoặc bị
   từ chối và chờ BTCOM xử lý. Không có họ tên, số điện thoại. Chi tiết và mẫu: SPEC mục 7b.
   Mặc định **tắt**. Lên bản này mà chưa bật thì không có tin nào mới.
2. **Tin "ĐÃ GIAO BƯU ĐIỆN" (chế độ Cơ bản).** Tên bưu điện trống hoặc đúng bằng "Bưu điện" (như mọi điểm giao trên chính thức) thì
   ghi kèm xã lấy từ địa chỉ, ví dụ "Bưu điện Xã Vạn An". Không tách được xã thì ghi kèm cả địa chỉ. Thay đổi này có hiệu lực ngay khi
   lên bản, không cần bật gì.

Không đổi luồng đơn, Lilog, ứng dụng tài xế, Telegram hay thông báo đẩy.

## 2. Thay đổi kỹ thuật

| Hạng mục | Nội dung |
|---|---|
| Bảng mới | **Không có.** Không chạy `db --sync` |
| Migration | Không có |
| Thiết lập mới (module tự tạo khi khởi động, chỉ tạo nếu chưa có) | `xeca-khovan.zalo.daily_summary` = `false` · `xeca-khovan.zalo.daily_sent` = `-` |
| Lịch chạy | Job lặp `{kind: 'zalo_summary'}` trong hàng đợi có sẵn `kv-daily`, cron `0 12 * * *` giờ Việt Nam, jobId `kv-zalo-daily-summary`. Máy chủ tự đặt khi khởi động |
| Màn Quản trị | Khung **"Nhóm Zalo vận hành"**: ô "Tin tổng hợp đơn chưa xong lúc 12:00 hằng ngày", nút **"Gửi thử tin tổng hợp"**, dòng "Lượt gần nhất" |

Chạy 2 máy thì vẫn chỉ một tin mỗi ngày. Trước khi gửi, máy phải giành quyền của ngày bằng một câu UPDATE trên
`xeca-khovan.zalo.daily_sent`. Hệ thống tự ghi thiết lập này (`<ngày>:sent` / `failed` / `sending:<mã>`), **không sửa tay**.
- Cửa sổ gửi là 11:55–12:30. Quá 12:30 mà chưa gửi được thì bỏ, không gửi bù.
- Máy đang gửi mà bị dừng giữa chừng thì hôm đó bỏ, không gửi lại.

## 3. Triển khai

1. Lên mã XECA nhãn `ycbs03.3` trên cả hai máy. Gói Lilog và ứng dụng giữ nguyên.
2. **Không triển khai sát giờ chạy:** tránh **11:45–12:35** (tin tổng hợp) và **01:20–01:45** (việc hằng ngày 01:30: tự khoá tài
   khoản, lập bảng kê). Khởi động lại đúng lúc job đang chạy thì có thể mất tin tổng hợp của hôm đó, hoặc việc 01:30 bị chạy lại.
3. Khởi động lại máy chủ XECA. Nhật ký có dòng `TỔNG KẾT KHỞI ĐỘNG XECA Kho vận: ĐẠT`. Kiểm hai thiết lập đã được tạo (System → Settings,
   hoặc `SELECT id, _value FROM res_setting WHERE id LIKE 'xeca-khovan.zalo.daily%'`). Phải có `daily_summary = false` và
   `daily_sent = -`.

Tới đây chưa có tin tổng hợp nào được gửi.

## 4. Bật (Quản trị)

Cần sẵn: nhóm Zalo vận hành đã bật theo ycbs03.2 (mã bot, chat.id, ô "Gửi thông báo vào nhóm Zalo"). Nhóm chính thức
"Sao Nghệ - XECA HÀNG HOÁ" có chat.id `zgr-247a7ee35a8fb3d1ea9e` (lấy ngày 25/12/2026).

1. XECA Kho vận → Bảng giá, ngày lễ, nhóm BTCOM → khung **Nhóm Zalo vận hành** → bấm **Gửi thử tin tổng hợp**. Trong nhóm phải có tin
   "[XECA] Đơn chưa xong lúc … (tin thử)" với số đơn lúc bấm. Tin thử gửi được cả khi đang tắt và không đụng lượt 12:00.
2. Đánh dấu **"Tin tổng hợp đơn chưa xong lúc 12:00 hằng ngày"** → **Lưu**. Tin chỉ gửi khi bật cả ô này lẫn "Gửi thông báo vào nhóm
   Zalo".
3. Sau 12:00: tin tới nhóm, dòng "Lượt gần nhất" ghi `<ngày>:sent`, số tin tháng tăng 1.

## 5. Quay lui

**Cách nhẹ (đề xuất):** bỏ dấu ô tin tổng hợp → **Lưu**. Từ lượt 12:00 kế tiếp không còn tin tổng hợp. Không cần hạ mã.

**Hạ mã về `ycbs03.2`:** tránh 11:45–12:35 và 01:20–01:45 như mục 3. Sau khi **cả hai máy** đã chạy `ycbs03.2`, phải gỡ lịch lặp
`zalo_summary` trong Redis. `ycbs03.2` không biết `kind: 'zalo_summary'`: nếu còn lịch thì mỗi 12:00 máy sẽ chạy lại việc hằng ngày
01:30 (tự khoá tài khoản, lập bảng kê). Gỡ từ thư mục mã trên một máy (dùng `config` của máy chủ):

```
node -e "
const c = require('./config').database; const Bull = require('bull');
const q = new Bull('kv-daily', Object.assign({redis: c.redis}, c.queue));
(async () => {
  for (const j of (await q.getRepeatableJobs()).filter(j => j.id === 'kv-zalo-daily-summary')){
    await q.removeRepeatableByKey(j.key); console.log('đã gỡ', j.key);
  }
  console.log('còn lại:', (await q.getRepeatableJobs()).map(j => j.key));
  await q.close();
})().catch(e => { console.error(e.message); process.exit(1); });"
```

Kết quả đúng: `đã gỡ __default__:kv-zalo-daily-summary::Asia/Ho_Chi_Minh:0 12 * * *` và "còn lại" chỉ có lịch
`kv-daily … 30 1 * * *`. Lệnh xoá cả lượt 12:00 đang chờ.
- **Đừng chạy khi còn máy chạy `ycbs03.3`:** máy đó khởi động lại sẽ đặt lịch lại.
- **Hai thiết lập `daily_*` cứ để lại:** `ycbs03.2` không đọc chúng.

Lệnh đã thử trên Redis riêng ở máy phát triển với Bull 4.9: hai máy cùng đặt lịch thì vẫn chỉ có một lịch; lệnh gỡ đúng lịch đó,
còn lịch 01:30.

## 6. Kiểm thử đã làm

- 42 kiểm thử mới (`test_zalo_daily.js`, máy chủ Zalo giả), gồm:
  - đếm đúng từng trạng thái, đối chiếu với `state-machine.js`;
  - ranh giới giờ Việt Nam: 11:54:59 không gửi; 11:55:00, 11:59:59, 12:00:00 và 12:30:00 gửi; 12:30:01 không gửi;
  - hai, ba máy cùng chạy (cả lệch đồng hồ 11:59:59 / 12:00:01) chỉ ra một tin;
  - chạy lại không gửi lặp; lỗi 503 rồi gửi lại ra đúng một tin; tắt thì không gửi;
  - chế độ Cơ bản chỉ cho loại tin này qua;
  - tên bưu điện kèm xã.
- Câu giành quyền chạy trên Postgres 16 thật: 10 kết nối cùng lúc, 20 vòng, mỗi vòng đúng một kết nối giành được.
- Bộ kiểm thử module: 487 kiểm thử, đạt 479. 6 lỗi do môi trường máy phát triển, trùng từng tên với khi chạy trên nhãn `ycbs03.2`
  (445 / 437). Toàn bộ kho: 15 lỗi môi trường, giống hệt `ycbs03.2`. Lint đạt.
- **Chưa thử:** trên lab, và với bot thật vào nhóm thật (xem trạng thái ở đầu).
