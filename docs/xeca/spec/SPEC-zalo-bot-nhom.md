# Đặc tả — Bot Zalo gửi thông báo vào nhóm Zalo vận hành (giai đoạn 1)

**Ngày soạn:** 22/12/2026 · **Trạng thái:** đã xong mã trên nhánh `tinh-nang/zalo-bot`, đặt trên nhãn chính thức `ycbs03.1` (chỉ trên máy, chưa đẩy, chưa gắn nhãn); chưa triển khai. Ghi chú phát hành: [GHI-CHU-PHAT-HANH-ycbs03.2-zalo.md](GHI-CHU-PHAT-HANH-ycbs03.2-zalo.md).
**Người quyết định:** anh Toàn (phụ trách sản phẩm XECA).
**Tài liệu Zalo:** https://bot.zaloplatforms.com/docs/ (đọc lại ngày 22/12/2026). Chỗ tài liệu khác với mô tả ban đầu: mục 12.

> **Nhóm Zalo là tính năng thử nghiệm của Zalo.** Trang "Bot tương tác với nhóm" ghi *"Tính năng đang trong giai đoạn thử nghiệm nội
> bộ, sẽ được ra mắt trong thời gian tới"*; trang Webhook ghi nhóm là *Beta*. Zalo có thể đổi hoặc ngừng tính năng này. Nhóm Telegram
> vận hành và thông báo đẩy trên ứng dụng tài xế vẫn là kênh chính; nhóm Zalo chỉ gửi **thêm**.

## 1. Phạm vi

- Bật thiết lập thì gửi thông báo vào **một** nhóm Zalo. Có ba chế độ (`xeca-khovan.zalo.ops_events`, mục 7):
  - **`basic` (mặc định, anh Toàn chốt nội dung giai đoạn 1 ngày 22/12/2026):** chỉ hai loại tin, mẫu tin riêng, ngắn (mục 7a):
    yêu cầu mới / sửa từ BTCOM, và xác nhận của đối tác kho trung chuyển.
  - **`important`** và **`all`:** gửi thêm các tin đang vào **nhóm Telegram vận hành XECA**, cùng nội dung, dạng chữ thường (bỏ định
    dạng Markdown của Telegram). Các tin này gồm tin đổi trạng thái đơn có mục tiêu `xeca` trong `targetsFor`, nhắc và cảnh báo quá hạn,
    tin chốt bảng kê, cảnh báo Quản trị.
- Nhóm Telegram của kho trung chuyển và nhóm Telegram của chủ hàng không có bản Zalo.
- Telegram và thông báo đẩy giữ nguyên, không đổi.
- **Chưa làm:** webhook (bot không trả lời tin trong nhóm), liên kết tài khoản Zalo của từng người, gửi tin riêng.

## 2. Hạn mức tin của bot

Theo bảng gói ở trang chủ https://bot.zaloplatforms.com/ (đọc 22/12/2026):

| Gói | Giá | Hạn mức tin | Khác |
|---|---|---|---|
| **Basic** (bot XECA đang dùng, `getMe` trả `account_type: "BASIC"` ngày 22/12/2026) | Miễn phí | **3.000 tin mỗi tháng** | tối đa 3 bot; mỗi bot tối đa 50 người dùng; tương tác với 3 nhóm (Beta) |
| Pro | 129.000đ/tháng, **"Sắp ra mắt"** | "được nâng cao", **chưa xác định** con số | — |
| Enterprise | — | **chưa xác định** | Zalo chuyển sang dịch vụ Zalo Official Account |

- **Tính vào hạn mức:** mỗi lần gọi `sendMessage` (trang sendMessage). Tin dài XECA tách thành nhiều tin, mỗi tin tính một lần.
  Tài liệu không nói tin bot nhận về có bị tính hay không.
- **Ngày đặt lại hạn mức:** chưa xác định. XECA đếm theo tháng dương lịch, giờ Việt Nam.
- **Cách nâng hạn mức:** chưa xác định. Gói Pro chưa mở, tài liệu không có quy trình nâng gói.
- **Xem số tin còn lại:** Zalo không có hàm API nào trả về. XECA tự đếm số tin đã gửi (mục 9).
- Hết hạn mức thì Zalo trả lỗi **429** "Quota exceeded — Vượt quá hạn mức tin nhắn hàng tháng của Bot".

Vì gói Basic chỉ khoảng 100 tin mỗi ngày, mặc định là chế độ **`basic`**, ít tin nhất (mục 7).

## 3. Tạo bot

1. Trên điện thoại, mở ứng dụng nhỏ **Zalo Bot Creator** trong Zalo và tạo bot. Bot của XECA tên **"Bot XECA kho vận"**.
2. Zalo gửi **mã bot** (token, dạng `<số>:<chuỗi>`) qua tin nhắn Zalo cho người tạo.
3. Mã bot là mật khẩu của bot: chỉ dán vào Service Provider (mục 4) hoặc biến môi trường khi chạy script thử. Không ghi vào tệp trong mã
   nguồn, không gửi qua chat. Lộ mã thì làm theo mục 11.

## 4. Đặt mã bot vào XECA

Mã bot lưu **mã hoá** trong bảng `sys_service_provider`, giống mã của Lilog và FCM. Không đặt trong `config/`.

1. Khởi động lại máy chủ sau khi lên bản này. Module tự tạo bản ghi **`xeca-zalo-bot`** ở `mode: log`: ghi log, không gửi Zalo.
2. Vào **System → Settings → Service Providers → `xeca-zalo-bot`**, sửa cấu hình:
   - `mode`: `bot`
   - `token`: mã bot
   - giữ nguyên `baseURL` (`https://bot-api.zaloplatforms.com`), `timeout_ms` (20000) và `min_interval_ms` (1000, tức cách nhau ít nhất 1 giây
     giữa hai tin)
3. Bấm **Test** của Service Provider. Kết quả đúng: `Ok — bot Bot XECA kho vận (BASIC)`.

Lưu mã bot hoặc đổi `mode` **có hiệu lực ngay ở tin kế tiếp, không cần khởi động lại**. Lõi báo mọi tiến trình nạp lại bộ gửi qua Redis.
Phòng khi tiến trình lỡ tin Redis hoặc bản ghi bị sửa thẳng trong CSDL, mỗi lần gửi XECA so `updated_at` của bản ghi với lần nạp trước,
khác thì nạp lại (`lib/zalo.js`, hàm `bot`).

Cách khác, không qua giao diện: `ZALO_BOT_TOKEN='…' node scripts/xk/zalo-thiet-lap.js ma-bot --xac-nhan <tên CSDL>` (mục 10).

Thiết lập `xeca-khovan.zalo.provider` (mặc định `xeca-zalo-bot`) chỉ cần đổi khi dùng một bản ghi provider khác.

## 5. Thêm bot vào nhóm bằng đường dẫn mời

Theo trang https://bot.zaloplatforms.com/docs/build-bot-interaction-with-group/:

1. Mở **Zalo Bot Creator**, chọn bot để vào trang của bot.
2. Ở mục **"Mời Bot vào nhóm"**, chia sẻ đường dẫn mời vào nhóm Zalo.
3. **Trưởng nhóm** bấm đường dẫn trong nhóm và xác nhận **"Thêm Bot vào Nhóm"**.
4. Bot gửi lời chào vào nhóm.

Trong nhóm, bot **chỉ nhận** hai loại tin:
- tin **nhắc tên bot**, khi gõ `@` rồi **chọn** bot trong danh sách hiện ra (gõ tay tên bot thì không tính);
- tin **trả lời** một tin của bot.

Bot vẫn gửi tin vào nhóm bình thường.

Ngày 22/12/2026 anh Toàn đã thêm bot vào nhóm thử **"Test bot zalo"** theo cách này.

## 6. Lấy chat.id của nhóm

Dùng script `scripts/xk/zalo-bot-thu.js`. Script đọc mã bot từ biến môi trường, không ghi tệp, không in mã ra màn hình.

```
export ZALO_BOT_TOKEN='<mã bot>'                       # gõ trong Terminal, không dán vào chat
node scripts/xk/zalo-bot-thu.js me                     # tên bot, loại tài khoản, có vào nhóm được không
# trong nhóm Zalo: gõ @, CHỌN bot, gửi một tin ngắn
node scripts/xk/zalo-bot-thu.js nhom                   # in "NHÓM chat.id = zgr-…"
node scripts/xk/zalo-bot-thu.js gui <chat.id> "Tin thử XECA Kho vận"
```

- `chat.id` của nhóm có dạng `zgr-…`. Nhóm thử "Test bot zalo" có chat.id là `zgr-c4267cfa93947aca2385`.
- `nhom` gọi `getUpdates`. Mỗi lần gọi Zalo trả **một** sự kiện, không có số thứ tự để đánh dấu đã đọc, nên tin đã nhận có thể không
  được trả lại ở lần chạy sau. Không thấy nhóm thì nhắc tên bot lại rồi chạy lại.
- **Thử ngày 25/12/2026:** Zalo **không giữ** tin cho lần đọc sau. Bot chỉ nhận tin nhắc tên được gửi **trong lúc** đang có một lượt
  `getUpdates` mở. Chạy `nhom` sau khi đã nhắc tên thì ra 0 sự kiện. Cách làm: mở lượt chờ trước (`nhom 50`, chạy lặp vài phút), rồi
  mới nhắc tên bot trong nhóm.
- Bot đang đặt webhook thì `getUpdates` không chạy. Giai đoạn 1 không dùng webhook.

**Kết quả thật ngày 22/12/2026:**
- `me`: bot "Bot XECA kho vận", `BASIC`, `can_join_groups = true`.
- `nhom`: lấy được chat.id nhóm từ tin "@Bot XECA kho vận Xin chào" lúc 12:10.
- `gui`: tin thử **tới nhóm**.

## 7. Bật gửi vào nhóm Zalo

Màn **XECA Kho vận → Bảng giá, ngày lễ, nhóm BTCOM → "Nhóm Zalo vận hành"** (quyền Quản trị `kv_manage`):

1. Kiểm tra dòng **Bot**: phải hiện tên bot, loại tài khoản và "vào nhóm được" (lấy từ `getMe`). Nếu báo mode=log hay lỗi thì làm lại
   mục 4.
2. Nhập **chat.id nhóm Zalo**, chọn **loại tin**, bấm **Lưu**.
3. Bấm **Gửi tin thử**. Tin thử gửi vào nhóm đã lưu, kể cả khi chưa bật, và có tính vào số tin của tháng. Mở nhóm Zalo xem tin đã tới chưa.
4. Đánh dấu **"Gửi thông báo vào nhóm Zalo"**, bấm **Lưu**.

Các thiết lập (`res_setting`, cũng sửa được ở System → Settings):

| Thiết lập | Mặc định | Ý nghĩa |
|---|---|---|
| `xeca-khovan.zalo.enabled` | `false` | `true` thì gửi thêm vào nhóm Zalo |
| `xeca-khovan.zalo.ops_group` | `-` | chat.id nhóm Zalo (`zgr-…`) |
| `xeca-khovan.zalo.ops_events` | `basic` | `basic`: hai loại tin, mẫu riêng (mục 7a) · `important`: tin quan trọng, nội dung như Telegram · `all`: như nhóm Telegram vận hành |
| `xeca-khovan.zalo.provider` | `xeca-zalo-bot` | bản ghi Service Provider |

**Tin nào tới nhóm Zalo** theo ba chế độ (✓ = gửi; "mẫu riêng" = mục 7a; "như Telegram" = nội dung tin Telegram, bỏ Markdown):

| Tin (thao tác) | `basic` (mặc định) | `important` | `all` |
|---|---|---|---|
| Yêu cầu mới từ BTCOM — `ingest` (b2 chặng 1, b14 chặng 2) | ✓ mẫu riêng | ✓ như Telegram | ✓ như Telegram |
| Yêu cầu SỬA từ BTCOM — `source_update` | ✓ mẫu riêng | — | ✓ |
| Đối tác nhận hàng tại bến — `receive_handover` (b9) | ✓ mẫu riêng | chỉ khi có chênh lệch | ✓ |
| Đối tác nhập kho — `stock_in` (b12) | ✓ mẫu riêng | chỉ khi có chênh lệch / hỏng / hết hạn | ✓ |
| Đối tác giao bưu điện — `deliver` (b18) | ✓ mẫu riêng | chỉ khi có chênh lệch | ✓ |
| Đối tác từ chối — `reject` (b3 / b15) | ✓ mẫu riêng | ✓ | ✓ |
| Giao bưu điện không được — `delivery_failed` | ✓ mẫu riêng | — | ✓ |
| Trả hàng về kho — `return_to_warehouse` | ✓ mẫu riêng | ✓ | ✓ |
| Huỷ đơn — `source_cancel`, `pickup_empty`, trạng thái `cancelled` | — | ✓ | ✓ |
| Chênh lệch / báo thiếu khác — `report_pickup_diff`, `pickup_shortage`, `lilog_shortage_declined`, `lilog_adjusted`, `report_weight_diff` | — | ✓ | ✓ |
| Các bước khác có nhóm XECA (xác nhận, chốt lịch, phân công, nhận hàng kho tổng, xuất kho, in phiếu, hoàn tất…) | — | — | ✓ |
| Nhắc và cảnh báo quá hạn — cảnh báo SLA có nhóm XECA; nhắc tài xế chưa xem sau 15 phút; nhắc vận hành chưa đọc sau 5 phút | — | ✓ | ✓ |
| Chốt bảng kê | — | ✓ | ✓ |
| Cảnh báo Quản trị — `alertAdmins`; gửi Lilog thất bại phải xử lý tay (`outbox_dead`) | — | ✓ | ✓ |
| Tin chỉ cho nhóm kho / nhóm chủ hàng (không có nhóm XECA), vd nhắc xác nhận 2 giờ | — | — | — |

Ở cả ba chế độ: cảnh báo về chính bot Zalo (hết hạn mức 429, mã bot sai 401) chỉ vào chuông web và nhóm Telegram, không vào nhóm Zalo.

### 7a. Mẫu tin chế độ `basic`

Mẫu riêng (`lib/zalo-basic.js`), không dùng `formatMessage` của Telegram. Chỉ tên và địa chỉ của tổ chức (kho, bưu điện). **Không** đưa
họ tên, số điện thoại người nhận (kể cả khi `drop_point.contact` hay `receiver_*` có dữ liệu). Giờ là giờ thao tác theo giờ Việt Nam: giờ
máy của người thao tác; nếu đồng hồ máy lệch (`clock_flag`) thì lấy giờ máy chủ. Tên đối tác lấy theo kho trung chuyển (`kv_hub.partner`).

**1. Yêu cầu mới / sửa từ BTCOM** (khi XECA nhận đơn từ Lilog):

```
[XECA] Yêu cầu mới từ BTCOM — KV1-261222-00001          (đơn BTCOM sửa rồi gửi lại: "Yêu cầu SỬA từ BTCOM")
Chặng 1: Kho tổng BTCOM → Kho Nghi Lộc                  (chặng 2: Kho Nghi Lộc → Bưu điện Nghi Lộc (Quán Hành, Nghi Lộc))
Số kiện: 4,5 · Khối lượng: 48 kg
Ngày cần đi: 24/12/2026
```

- Chặng 1: `<tên kho lấy hàng (pickup.name)> → <tên kho trung chuyển>`. Chặng 2: `<tên kho trung chuyển> → <tên bưu điện>
  (<địa chỉ bưu điện>)`.
- Dòng số kiện dùng số kiện Lilog (mỗi dòng phiếu tính một lần), chỉ khi bật số kiện (`xeca-khovan.packs.enabled`) **và** mọi dòng đều
  có số. Nếu không: `20,5 đơn vị · 2 mặt hàng · Khối lượng: 48 kg` (tổng số lượng, số mã hàng khác nhau).
- Khối lượng: `total_weight` của yêu cầu. Ngày cần đi: `requested_date`.

**2. Xác nhận của đối tác kho trung chuyển** (một dòng):

| Bước | Mẫu |
|---|---|
| b9 nhận hàng tại bến | `[XECA] <mã> — <đối tác> ĐÃ NHẬN HÀNG tại bến · 08:15 23/12/2026` |
| b12 nhập kho | `[XECA] <mã> — <đối tác> ĐÃ NHẬP KHO · 32,5 kg · 08:15 23/12/2026` — có dòng thiếu / hỏng / hết hạn thì thêm ` · có chênh lệch`. Kg thực nhập = Σ(số thực nhập × kg/đơn vị), cách tính như lượt phí nhập kho (dòng hỏng / hết hạn là 0) |
| b18 giao bưu điện | `[XECA] <mã> — <đối tác> ĐÃ GIAO BƯU ĐIỆN <tên bưu điện> · 2 kiện · 08:15 23/12/2026` — số kiện đếm ở b18 khi bật số kiện, không thì tổng số lượng giao (`5 đơn vị`). Tên bưu điện trống hoặc đúng bằng "Bưu điện" (như mọi `drop_point.name` trên chính thức) thì ghi kèm phần cấp xã của địa chỉ (`Bưu điện Xã Vạn An`; nhận "Xã / Phường / Thị trấn / Đặc khu …"); không tách được thì ghi kèm cả địa chỉ (ycbs03.3) |
| Từ chối (b3 / b15) | `[XECA] <mã> — <đối tác> TỪ CHỐI yêu cầu · Lý do: <lý do> · <giờ>` |
| Giao bưu điện không được | `[XECA] <mã> — <đối tác> GIAO BƯU ĐIỆN KHÔNG ĐƯỢC · Lý do: <lý do> · <giờ>` |
| Trả hàng về kho | `[XECA] <mã> — <đối tác> TRẢ HÀNG VỀ KHO · <giờ>` |

Tắt nhóm Zalo: bỏ dấu "Gửi thông báo vào nhóm Zalo" rồi Lưu, hoặc đặt `xeca-khovan.zalo.enabled = false`. Không cần khởi động lại.

### 7b. Tin tổng hợp hằng ngày 12:00 (ycbs03.3, anh Toàn chốt 25/12/2026)

Mỗi ngày đúng 12:00 giờ Việt Nam, kể cả chủ nhật và ngày lễ, gửi **một** tin vào nhóm Zalo vận hành (`lib/zalo-daily.js`).

- **Bật / tắt:** ô "Tin tổng hợp đơn chưa xong lúc 12:00 hằng ngày" trên khung "Nhóm Zalo vận hành". Thiết lập là
  `xeca-khovan.zalo.daily_summary`, mặc định **tắt**. Tin chỉ gửi khi bật cả ô này lẫn "Gửi thông báo vào nhóm Zalo".
  Nút "Gửi thử tin tổng hợp" gửi ngay tin theo số đơn lúc bấm, có ghi "(tin thử)", gửi cả khi đang tắt, không đụng lượt 12:00.
- **Chế độ `basic`:** vẫn chặn mọi tin dựng sẵn khác, nhưng cho riêng loại tin này đi qua (`zalo.DAILY_KIND`). Chế độ
  `important` và `all` cũng cho đi qua.
- **Đếm theo trạng thái hiện tại,** không giới hạn ngày tạo:

| Mục | Trạng thái |
|---|---|
| 1. XECA chưa giao ra bến | chặng 1 `confirmed`, `scheduled`, `hn_assigned`, `hn_accepted`, `picked_up`. Có đơn `confirmed` thì thêm dòng "(N đơn chờ <đối tác> hẹn giờ)" |
| 2. <đối tác> chưa nhận tại bến | chặng 1 `awaiting_handover` |
| 3. Đã nhận ở bến, chưa nhập kho | chặng 1 `handed_over`, `in_transit`, `awaiting_stock_in` |
| 4. Chưa giao bưu điện | chặng 2 `waiting_confirm`, `confirmed`, `assigned`, `shipped` |
| Khác (chỉ khi có) | chặng 1 `waiting_confirm` ("N đơn chờ <đối tác> xác nhận"), `handover_refused` ("M đơn bị từ chối tại bến"); `rejected` cả hai chặng ("K đơn bị từ chối, chờ BTCOM xử lý") |

- **Để ngoài tin,** dù chưa kết thúc (anh Toàn chốt ngày 25/12/2026): chặng 2 `delivered` (chờ biên bản) và `completed` (chờ nhận
  02 liên). Kiểm thử đối chiếu với `state-machine.js`. Thêm trạng thái mới mà chưa xếp vào nhóm nào thì kiểm thử báo lỗi.
- **Mỗi mục ghi:** số đơn, tổng kg (`total_weight`), và 5 số cuối của mã đơn xếp từ cũ đến mới (theo `created_at`). Tối đa 10 mã,
  sau đó ghi "và N đơn khác". Mục 0 đơn chỉ ghi "0 đơn". Cả bốn mục bằng 0 thì thay bằng một dòng "Không còn đơn tồn" (vẫn gửi).
- **Tên đối tác** lấy từ các kho trung chuyển đang hoạt động (`kv_hub.partner`); có nhiều đối tác thì ghi "A / B". Không có họ tên,
  số điện thoại.

```
[XECA] Đơn chưa xong lúc 12:00 25/12/2026
1. XECA chưa giao ra bến: 5 đơn · 4.953,3 kg
   (4 đơn chờ Sao Nghệ hẹn giờ)
   00046, 00057, 00058, 00059, 00060
2. Sao Nghệ chưa nhận tại bến: 0 đơn
3. Đã nhận ở bến, chưa nhập kho: 2 đơn · 1.844 kg
   00044, 00056
4. Chưa giao bưu điện: 0 đơn
```

**Chỉ một tin mỗi ngày** (chính thức chạy 2 máy):
- **Lịch:** job lặp `{kind: 'zalo_summary'}` trong hàng đợi hằng ngày có sẵn `kv-daily`, cron `0 12 * * *`, múi giờ
  `Asia/Ho_Chi_Minh`, jobId `kv-zalo-daily-summary`. Hai máy cùng đặt lịch thì Bull chỉ giữ một lịch.
- **Giành quyền gửi:** trước khi gửi, máy phải giành quyền của ngày bằng **một câu UPDATE có điều kiện** trên thiết lập
  `xeca-khovan.zalo.daily_sent`, không dùng bảng mới. Giá trị chuyển `'<ngày>:sending:<mã lượt>'` → `'<ngày>:sent'`, hoặc →
  `'<ngày>:failed'` nếu chưa gửi được đoạn nào. Sau `failed` thì lượt sau giành lại được. Hai máy cùng chạy thì Postgres khoá dòng,
  chỉ một máy đổi được. Đã thử trên Postgres 16 thật: 10 kết nối giành cùng lúc, 20 vòng, mỗi vòng đúng một máy giành được.
- **Khởi động lại / Bull chạy lại job:** ngày đã `sent` thì không gửi. Đang `sending` (máy gửi dừng giữa chừng, không biết tin đã
  tới Zalo chưa) thì cũng **không** gửi lại: thà thiếu một tin còn hơn gửi lặp.
- **Lỗi tạm thời** (403 / 408 / 503 / mạng) khi chưa gửi được đoạn nào: trả quyền (`failed`) rồi ném lỗi, để Bull gửi lại 3 phút một
  lần, tối đa 4 lượt. Lỗi không gửi lại được (400 / 401 / 429…): ghi `failed`, không ném.
- **Giới hạn:** Zalo không có khoá chống trùng. Nếu Zalo đã nhận tin mà phản hồi bị mất (hết thời gian chờ), bộ gửi tự gửi lại
  (giống mọi tin khác), nên có thể lặp một lần.
- **Cửa sổ gửi** 11:55:00–12:30:00 giờ Việt Nam, lịch chạy vẫn 12:00. Mở sớm 5 phút vì đồng hồ hai máy lệch vài giây: trước đây
  job chạy lúc 11:59:59 bị bỏ cả ngày (anh Toàn 25/12/2026). Quá 12:30 mà chưa gửi được thì bỏ, không gửi bù. Máy chủ dừng lúc
  12:00 rồi chạy lại trước 12:30 thì Bull chạy job đang chờ, vẫn gửi.

## 8. Cách gửi và xử lý lỗi

- **Kênh riêng trong hàng đợi:** bộ gửi Zalo là kênh riêng `zalo` trong hàng đợi `kv-notify`, đứng cạnh `telegram`, `fcm` và `system`.
  Kênh này chỉ được xếp khi đã bật thiết lập.
- **Tin gửi thẳng:** nhắc quá hạn, nhắc vận hành chưa đọc, chốt bảng kê và cảnh báo Quản trị không đi qua hàng đợi `kv-notify`. Các tin
  này được xếp thêm một job `zalo` riêng; nhắc quá hạn và chốt bảng kê có `jobId` cố định nên khi job gốc chạy lại thì không xếp trùng.
- **Lỗi Zalo không làm gửi lặp Telegram:** Bull chỉ gửi lại job Zalo.
- **Tin dài:** tin quá 2000 ký tự được tách thành nhiều tin, mỗi tin có tiền tố `(i/n)`. Chỗ cắt ưu tiên ở xuống dòng, rồi đến khoảng trắng.
- **Giới hạn tốc độ:** mỗi tiến trình gửi cách nhau ít nhất `min_interval_ms` (mặc định 1 giây). Tài liệu Zalo không nêu giới hạn tốc độ.
- **Định dạng:** không gửi `parse_mode`. Chế độ `basic` dùng mẫu riêng (mục 7a); `important` / `all` dùng nội dung tin Telegram nhưng
  không có ký tự thoát Markdown (vd `nv_kho`, không phải `nv\_kho`).

Xử lý từng mã lỗi (quyết định 22/12/2026):

| Mã Zalo | Ý nghĩa theo tài liệu | XECA làm gì |
|---|---|---|
| 403 | "Internal server error", lỗi hệ thống Zalo | gửi lại, giãn cách tăng dần: trong bộ gửi gửi lại 2 lần (chờ 2 giây, 4 giây); vẫn lỗi thì Bull chạy lại job Zalo, tối đa 3 lần chạy, chờ từ 30 giây |
| 408 | quá thời gian chờ | gửi lại như 403 |
| 503 | Zalo bảo trì | gửi lại như 403 |
| lỗi mạng / quá 20 giây | — | gửi lại như 403 |
| 429 | hết hạn mức tin trong tháng | **không gửi lại**; cảnh báo Quản trị (mục 9) |
| 401 | mã bot sai / hết hạn | **không gửi lại**; cảnh báo Quản trị "Mã bot Zalo sai hoặc đã đặt lại" (một lần mỗi giờ) |
| 400, 404 | sai tham số / sai tên hàm | không gửi lại |
| 410, 422, 423 | sai chat_id / bot không được gửi vào nhóm / nội dung bị cấm | không gửi lại |

Tin dài đã gửi được một phần thì gặp lỗi gì cũng không gửi lại, vì gửi lại sẽ lặp các phần đã tới nhóm. Mọi lỗi đều được ghi log
(không có mã bot) và cộng vào số lần lỗi của tháng.

## 9. Đếm tin và cảnh báo hết hạn mức

- Bảng **`kv_zalo_usage`** có một dòng mỗi tháng (`month` = `YYYY-MM`, giờ Việt Nam), với các cột:
  - `sent`: số tin đã tới Zalo;
  - `failed`: số lần lỗi;
  - `last_error`, `last_error_at`: lỗi gần nhất và thời điểm;
  - `quota_at`: lúc Zalo báo hết hạn mức.
- Màn Quản trị hiện **"Tin tháng YYYY-MM: x / 3.000 (hạn mức gói Basic)"**, số lần lỗi, lỗi gần nhất và lúc hết hạn mức.
- Gặp 429: cảnh báo Quản trị qua **chuông web** và **nhóm Telegram XECA**, **một lần mỗi ngày** (khoá `zalo_quota_<ngày>`, giữ 24 giờ).
  Cảnh báo này không gửi vào nhóm Zalo. Các tin sau vẫn gọi Zalo một lần mỗi tin, không gửi lại, nên hệ thống tự chạy lại khi Zalo đặt
  lại hạn mức.
- Số đếm là số XECA tự ghi. Gửi bằng script thử hay từ nơi khác không được tính.

## 10. Triển khai

1. Lên mã. Tạo bảng **chỉ cho model này**: `node scripts/xk/zalo-thiet-lap.js bang --dryrun` rồi `node scripts/xk/zalo-thiet-lap.js bang`
   (gọi `node scripts/setup.js db --sync -m kv.zalo.usage [--dryrun]`). Không dùng `-M xeca-khovan` hay `db --sync` cả hệ cho việc này.
   Chưa có bảng thì vẫn gửi được, chỉ không đếm, và màn Quản trị báo "chưa có bảng kv_zalo_usage".
2. Khởi động lại máy chủ. Module tạo 4 thiết lập `xeca-khovan.zalo.*` (tắt) và Service Provider `xeca-zalo-bot` (`mode: log`).
3. Làm mục 4, rồi mục 7. Hoặc dùng lệnh thiết lập bên dưới.
4. Quay lui: tắt thiết lập. Không cần gỡ bảng hay provider.

Lệnh thiết lập `scripts/xk/zalo-thiet-lap.js` dùng được cho lab, chính thức và bản thử ở máy. Lệnh đọc CSDL theo `SA_CONFIG` như máy chủ,
chạy lại nhiều lần không hỏng. Lệnh ghi phải có `--xac-nhan <tên CSDL đang trỏ>`. Mã bot chỉ đọc từ biến môi trường `ZALO_BOT_TOKEN`,
không in ra, không ghi tệp.

| Lệnh | Việc |
|---|---|
| `kiem` | Xem hiện trạng (chỉ đọc): bảng, 4 thiết lập, provider (mode, đã có mã chưa — không in mã), getMe, số tin tháng này |
| `bang [--dryrun]` | Tạo bảng `kv_zalo_usage` |
| `ma-bot --xac-nhan <CSDL>` | Lưu `ZALO_BOT_TOKEN` vào provider, `mode: bot` (giữ các khoá cấu hình khác) |
| `mode-log --xac-nhan <CSDL>` | Provider về `mode: log` (không gửi Zalo) |
| `nhom <chat.id> [--loai basic\|important\|all] --xac-nhan <CSDL>` | Đặt nhóm và chế độ tin |
| `bat` / `tat` `--xac-nhan <CSDL>` | Bật / tắt gửi vào nhóm Zalo |
| `gui-thu --xac-nhan <CSDL>` | Gửi một tin thử (tính vào số tin tháng) |

Trên máy chủ chạy bằng Docker: `docker exec [-e ZALO_BOT_TOKEN] <container XECA> node scripts/xk/zalo-thiet-lap.js …`.

## 11. Đặt lại mã bot khi lộ

Theo trang https://bot.zaloplatforms.com/docs/authorize/, mã bot **không hết hạn cho tới khi chủ bot chủ động đặt lại**.

1. Trong **Zalo Bot Creator**, mở bot và đặt lại (tạo lại) mã bot. Tên nút trên ứng dụng chưa kiểm tra, xem trang tài liệu trên. Mã cũ
   hết hiệu lực ngay.
2. Từ lúc đó tới khi cập nhật mã mới, tin vào nhóm Zalo bị lỗi 401. Quản trị nhận cảnh báo "Mã bot Zalo sai hoặc đã đặt lại"; Telegram
   không bị ảnh hưởng.
3. Dán mã mới vào **Service Providers → `xeca-zalo-bot` → `token`**, bấm **Test**, rồi bấm **Gửi tin thử** trên màn Quản trị.
   Có hiệu lực ngay, không cần khởi động lại.
4. Nếu mã cũ từng được `export` trong Terminal thì mã còn trong lịch sử lệnh (`~/.zsh_history`). Đặt lại mã thì bản đó cũng vô hiệu.

## 12. Chỗ tài liệu Zalo khác mô tả ban đầu

| Mô tả ban đầu | Tài liệu chính thống / thực tế |
|---|---|
| `getUpdates` trả danh sách tin | Trả **một** sự kiện (`result` = `{event_name, message}`), không có `offset` / `update_id`. Không có sự kiện mới thì trả lỗi 408. Hỗ trợ GET, POST, JSON và form. |
| 403 là "bị cấm" | Tài liệu ghi 403 là **lỗi hệ thống**, thử lại sau. Vẫn gửi lại như kế hoạch. |
| 429 là "quá nhiều yêu cầu", gửi lại giãn cách | 429 là **hết hạn mức tin trong tháng**. Gửi lại không có tác dụng nên không gửi lại, chỉ cảnh báo Quản trị. |
| Chỉ có 400/401/403/404/408/429 | Có thêm 410 (sai chat_id), 422 (không được gửi), 423 (nội dung bị cấm), 503 (bảo trì), 424–433 (ảnh, sticker, tệp). |
| Không nói về định dạng | `sendMessage` có `parse_mode` (`markdown` / `html`) và `text_styles`. XECA **không dùng** (gửi chữ thường). |
| `getMe` theo tài liệu: `id`, `account_name`, `account_type`, `can_join_groups` | Thực tế có thêm `display_name` (tên bot). |
| `getWebhookInfo` có trong tài liệu | Thực tế ngày 22/12/2026 gọi hàm này bị Zalo trả **404**. Script thử bỏ qua lỗi này. |
| Nhóm là tính năng bình thường | Nhóm đang **Beta / thử nghiệm nội bộ**. Trong nhóm, bot chỉ nhận tin nhắc tên hoặc tin trả lời tin của bot. |
| Không nói giới hạn tốc độ | Tài liệu không nêu. XECA tự giới hạn 1 tin/giây mỗi tiến trình. |

## 13. Mã nguồn

| Tệp | Nội dung |
|---|---|
| `modules/xeca-khovan/providers/zalo-bot.js` | Bộ gửi `xeca-zalo-bot`: gọi Bot API, tách tin, phân loại lỗi, gửi lại, giới hạn tốc độ, che mã bot trong lỗi |
| `modules/xeca-khovan/lib/zalo.js` | Thiết lập, lọc tin theo chế độ, gửi, đếm theo tháng, cảnh báo 429 / 401, xếp job cho tin gửi thẳng |
| `modules/xeca-khovan/lib/zalo-basic.js` | Mẫu tin chế độ `basic`; tên bưu điện kèm xã (`postName`) |
| `modules/xeca-khovan/lib/zalo-daily.js` | Tin tổng hợp hằng ngày 12:00: đếm, dựng tin, giành quyền gửi của ngày (mục 7b) |
| `modules/xeca-khovan/worker.js` | Hàng đợi `kv-daily`: job 01:30 cũ và job 12:00 `zalo_summary` |
| `modules/xeca-khovan/lib/notifier.js` | Kênh `zalo`; tin chốt bảng kê và `alertAdmins` xếp job Zalo; `claimAlert` nhận chu kỳ riêng |
| `modules/xeca-khovan/lib/queues.js` | `NOTIFY_ADAPTERS` thêm `zalo` (chỉ xếp khi đã bật) |
| `modules/xeca-khovan/lib/reminders.js` | Nhắc 15 phút và nhắc vận hành chưa đọc xếp job Zalo |
| `modules/xeca-khovan/models/kv.zalo.usage.js` | Bảng đếm; `status` / `save` / `test_send` / `test_summary` cho màn Quản trị |
| `modules/xeca-khovan/views/settings.pug` | Khung "Nhóm Zalo vận hành" |
| `modules/xeca-khovan/index.js` | Thiết lập, bản ghi provider mặc định, đăng ký provider và model |
| `scripts/xk/zalo-bot-thu.js` | Script kiểm khả thi `me` / `nhom` / `gui` |
| `scripts/xk/zalo-thiet-lap.js` | Lệnh thiết lập cho lab / chính thức (mục 10) |
| `modules/xeca-khovan/test/test_zalo.js` | 50 kiểm thử với máy chủ Zalo giả (không gọi Zalo thật) |
| `modules/xeca-khovan/test/test_zalo_daily.js` | 42 kiểm thử tin tổng hợp và tên bưu điện, máy chủ Zalo giả |

## 14. Kiểm thử

`node --test modules/xeca-khovan/test/test_zalo.js` dùng một máy chủ HTTP cục bộ đóng vai Zalo. Các trường hợp:
- tắt thiết lập thì không xếp job và không gửi;
- bật thì `zalo` là job riêng;
- mặc định `basic`; từng mẫu `basic` (yêu cầu mới chặng 1 có / không có số kiện, chặng 2, đơn sửa, b9, b12 có / không chênh lệch, b18 có /
  không số kiện, từ chối, giao không được, trả về kho), không lộ tên / số điện thoại người nhận; ở `basic` không tin nào khác tới Zalo;
- lọc theo `important` / `all`; chỉ gửi tin có mục tiêu nhóm XECA;
- nội dung giống Telegram nhưng không có ký tự thoát Markdown;
- tách tin dài (mỗi tin ≤ 2000 ký tự, đánh số, không mất chữ);
- 403 / 408 / 503 gửi lại giãn cách tăng dần;
- 429 / 401 / 400 / 404 / 410 / 422 / 423 không gửi lại;
- lỗi không lộ mã bot; lỗi mạng gửi lại được; giới hạn tốc độ;
- lỗi Zalo không làm Telegram gửi lặp hoặc thiếu;
- đếm tin theo tháng; 429 cảnh báo một lần mỗi ngày và không vào nhóm Zalo; 401 cảnh báo mã bot;
- cảnh báo Quản trị và nhắc 15 phút xếp job Zalo riêng với `jobId` cố định;
- lưu mã bot / đổi mode ở Service Providers có hiệu lực ở lần gửi kế tiếp dù tiến trình không nhận tin Redis (log → bot → mã cũ báo 401 →
  mã đúng); bản ghi không đổi thì không nạp lại; chưa có bản ghi thì bỏ qua êm;
- Telegram không cấu hình (nhóm `-`, không có provider `telegram`, như bản chính thức): job Telegram bỏ qua êm, job Zalo vẫn gửi; cảnh báo
  Quản trị tới chuông web và nhóm Zalo; 429 / 401 vẫn cảnh báo qua web; nhắc 15 phút và chốt bảng kê vẫn xếp tin Zalo.

Toàn bộ bộ kiểm thử module (`npm run test:xeca-khovan`) sau khi đặt nhánh lên nhãn `ycbs03.1`, ngày 22/12/2026: **445 kiểm thử, đạt 437**.
6 kiểm thử lỗi do môi trường máy phát triển (bộ in Aspose không chạy trên Mac, thiếu `config/dev.js`). Cùng lệnh chạy trên đúng nhãn
`ycbs03.1`: 395 kiểm thử, đạt 387, **cùng 6 lỗi đó, trùng từng tên**. Nhánh thêm đúng 50 kiểm thử Zalo, đạt cả 50. Lint đạt.

### 14.1 Thử trên cặp máy cục bộ (22/12/2026)

Cặp XECA 3713 / Lilog giả lập 3717 chạy nhánh `tinh-nang/zalo-bot` (4175974f) với gói integ-XECA 2.1.2. Bộ gửi `xeca-zalo-bot` để
`mode: bot` nhưng trỏ vào máy chủ Zalo GIẢ, mã giả. Chưa dùng mã bot thật vì mã bot chỉ anh Toàn tự đặt. Telegram trỏ vào máy chủ Telegram giả.
Thiết lập lưu qua chính hàm của màn Quản trị: chat.id `zgr-c4267cfa93947aca2385`, chế độ `basic`, bật.

Tin tới nhóm Zalo (giả), theo thứ tự, mỗi tin cách nhau 1 giây:

| Giờ | Tin |
|---|---|
| 12:59:39 | Tin thử từ nút "Gửi tin thử" |
| 12:59:53–56 | 4 tin "Yêu cầu mới từ BTCOM": KV1-…00503, KV1-…00504 (chặng 1); KV2-…00505, KV2-…00506 (chặng 2, có tên và địa chỉ bưu điện) |
| 13:00:25 | KV1-…00504 — Sao Nghệ TỪ CHỐI yêu cầu · Lý do: … |
| 13:00:39 | KV1-…00503 — Sao Nghệ ĐÃ NHẬN HÀNG tại bến |
| 13:00:40 | KV1-…00503 — Sao Nghệ ĐÃ NHẬP KHO · 158 kg |
| 13:00:47 | KV2-…00505 — Sao Nghệ ĐÃ GIAO BƯU ĐIỆN … · 2 đơn vị |
| 13:00:48 | KV2-…00506 — Sao Nghệ GIAO BƯU ĐIỆN KHÔNG ĐƯỢC · Lý do: … |

Các kết quả:
- Bộ đếm trên màn Quản trị: tháng 2026-12 có 10 tin gửi, 0 lỗi. Con số này khớp với 10 tin máy chủ giả nhận được.
- Telegram nhận 29 tin cho cùng các bước, đủ mọi bước như trước khi có Zalo.
- Không có tin Zalo nào cho các bước khác (xác nhận, hẹn giờ, phân tài xế, bốc hàng, xuất phiếu…).
- Tắt thiết lập, rồi làm "trả về kho" cho KV2-…00506 và tạo một yêu cầu mới. Kết quả: Zalo nhận 0 tin, Telegram nhận 2 tin, bộ đếm giữ ở 10.

Gửi thật (22/12/2026, 13:3x): Docker không khởi động lại được (Docker Desktop báo lỗi), nên không chạy lại cặp với mã thật. Thay vào đó,
`providers/zalo-bot.js` của nhánh, với mã bot thật đọc từ biến môi trường, gửi lại đúng 9 tin `basic` mà cặp đã tạo vào nhóm
"Test bot zalo", kèm 1 tin mở đầu. getMe đạt (Bot XECA kho vận, BASIC). Zalo nhận cả 10 tin, mỗi tin trả `message_id`, không lỗi.
Còn lại: chạy trọn cặp với mã thật khi Docker chạy lại được. Không có chỗ nào khác ngoài `baseURL` và mã bot.

### 14.2 Thử lệnh thiết lập và các mục (a), (b) trên cặp máy cục bộ, bot thật (22/12/2026, sau khi đặt lên `ycbs03.1`)

CSDL cặp được đưa về như máy chưa có Zalo (không bảng, không thiết lập, không provider), không có Telegram (nhóm `-`, không có provider
`telegram`) — đúng tình trạng chính thức. Theo thứ tự:

1. `kiem` báo đủ ba chỗ còn thiếu. `nhom` không có `--xac-nhan`: từ chối. Có `--xac-nhan` nhưng máy chủ chưa khởi động bản mới: báo
   "khởi động máy chủ bản có nhóm Zalo một lần". `bang --dryrun`: chỉ `CREATE TABLE kv_zalo_usage` + một chỉ mục, không mất dữ liệu; `bang`: đạt.
2. Khởi động XECA (nhánh này): ĐẠT, tạo 4 thiết lập và provider `mode: log`. `nhom zgr-… --loai basic`: đạt.
3. **(a)** Màn Quản trị của máy chủ đang chạy đọc provider (`mode: log`). Từ tiến trình khác: `ma-bot` lưu mã thật. Không khởi động lại, màn
   Quản trị thấy ngay `mode: bot`, getMe "Bot XECA kho vận (BASIC)", **Gửi tin thử** tới nhóm thật.
4. **(b)** `bat`. Đối tác từ chối KV2-261222-00507: tin TỪ CHỐI tới nhóm thật; job Telegram chỉ ghi "chưa cấu hình provider telegram", không
   lỗi. Lưu tạm mã sai: Gửi tin thử báo "Zalo 401: mã bot Zalo sai hoặc đã đặt lại"; **4 tài khoản Quản trị nhận chuông web**; bộ đếm ghi 1
   lỗi. Lưu lại mã đúng: getMe đạt.
5. Mã bot không có trong nhật ký máy chủ, bảng `sys_log`, hay tệp nào; trong CSDL chỉ ở dạng mã hoá.
6. Dọn: `tat`; xoá provider `xeca-zalo-bot` (chứa mã đã mã hoá), 4 thiết lập và bảng `kv_zalo_usage` trên CSDL cặp; tắt cặp.
