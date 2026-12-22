# Đặc tả — Bot Zalo gửi thông báo vào nhóm Zalo vận hành (giai đoạn 1)

**Ngày soạn:** 22/12/2026 · **Trạng thái:** đã xong mã trên nhánh `tinh-nang/zalo-bot` (chỉ trên máy, chưa đẩy, chưa gắn nhãn); chưa triển khai.
**Người quyết định:** anh Toàn (phụ trách sản phẩm XECA).
**Tài liệu Zalo:** https://bot.zaloplatforms.com/docs/ (đọc lại ngày 22/12/2026). Chỗ tài liệu khác với mô tả ban đầu: mục 12.

> **Nhóm Zalo là tính năng thử nghiệm của Zalo.** Trang "Bot tương tác với nhóm" ghi *"Tính năng đang trong giai đoạn thử nghiệm nội
> bộ, sẽ được ra mắt trong thời gian tới"*; trang Webhook ghi nhóm là *Beta*. Zalo có thể đổi hoặc ngừng tính năng này. Nhóm Telegram
> vận hành và thông báo đẩy trên ứng dụng tài xế vẫn là kênh chính; nhóm Zalo chỉ gửi **thêm**.

## 1. Phạm vi

- Bật thiết lập thì tin đang vào **nhóm Telegram vận hành XECA** được gửi thêm vào **một** nhóm Zalo, cùng nội dung, dạng chữ thường (bỏ
  định dạng Markdown của Telegram). Các tin này gồm:
  - tin đổi trạng thái đơn có mục tiêu `xeca` trong `targetsFor`;
  - nhắc và cảnh báo quá hạn;
  - tin chốt bảng kê;
  - cảnh báo Quản trị.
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

Vì gói Basic chỉ khoảng 100 tin mỗi ngày, mặc định chỉ gửi **tin quan trọng** (mục 7).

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
| `xeca-khovan.zalo.ops_events` | `important` | `important`: chỉ tin quan trọng · `all`: như nhóm Telegram vận hành |
| `xeca-khovan.zalo.provider` | `xeca-zalo-bot` | bản ghi Service Provider |

**Tin quan trọng** (`important`, quyết định 22/12/2026):

| Loại | Tin |
|---|---|
| Đơn mới | `ingest`: đơn mới từ BTCOM (b2 / b14) |
| Đối tác từ chối | `reject`, trạng thái `rejected` |
| Huỷ đơn | `source_cancel`, `pickup_empty`, trạng thái `cancelled` |
| Chênh lệch / báo thiếu | có dòng chênh lệch (`diff > 0`), `report_pickup_diff`, `pickup_shortage`, `lilog_shortage_declined`, `lilog_adjusted`, `report_weight_diff` |
| Hàng hết hạn / hỏng | cờ `expired` hoặc `damaged` |
| Trả về kho | `return_to_warehouse`, trạng thái `returned` |
| Nhắc và cảnh báo quá hạn | cảnh báo SLA (`sla`) có nhóm XECA; nhắc tài xế chưa xem việc sau 15 phút; nhắc vận hành chưa đọc sau 5 phút |
| Chốt bảng kê | tin chốt bảng kê |
| Cảnh báo Quản trị | `alertAdmins` (vd máy chủ thiếu phông chữ); gửi Lilog thất bại phải xử lý tay (`outbox_dead`) |

Tắt nhóm Zalo: bỏ dấu "Gửi thông báo vào nhóm Zalo" rồi Lưu, hoặc đặt `xeca-khovan.zalo.enabled = false`. Không cần khởi động lại.

## 8. Cách gửi và xử lý lỗi

- **Kênh riêng trong hàng đợi:** bộ gửi Zalo là kênh riêng `zalo` trong hàng đợi `kv-notify`, đứng cạnh `telegram`, `fcm` và `system`.
  Kênh này chỉ được xếp khi đã bật thiết lập.
- **Tin gửi thẳng:** nhắc quá hạn, nhắc vận hành chưa đọc, chốt bảng kê và cảnh báo Quản trị không đi qua hàng đợi `kv-notify`. Các tin
  này được xếp thêm một job `zalo` riêng; nhắc quá hạn và chốt bảng kê có `jobId` cố định nên khi job gốc chạy lại thì không xếp trùng.
- **Lỗi Zalo không làm gửi lặp Telegram:** Bull chỉ gửi lại job Zalo.
- **Tin dài:** tin quá 2000 ký tự được tách thành nhiều tin, mỗi tin có tiền tố `(i/n)`. Chỗ cắt ưu tiên ở xuống dòng, rồi đến khoảng trắng.
- **Giới hạn tốc độ:** mỗi tiến trình gửi cách nhau ít nhất `min_interval_ms` (mặc định 1 giây). Tài liệu Zalo không nêu giới hạn tốc độ.
- **Định dạng:** không gửi `parse_mode`. Nội dung giống tin Telegram nhưng không có ký tự thoát Markdown (vd `nv_kho`, không phải `nv\_kho`).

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

1. Lên mã. Tạo bảng: `node scripts/setup.js db --sync -m kv.zalo.usage` (hoặc `-M xeca-khovan`). Chưa có bảng thì vẫn gửi được, chỉ
   không đếm, và màn Quản trị báo "chưa có bảng kv_zalo_usage".
2. Khởi động lại máy chủ. Module tạo 4 thiết lập `xeca-khovan.zalo.*` (tắt) và Service Provider `xeca-zalo-bot` (`mode: log`).
3. Làm mục 4, rồi mục 7.
4. Quay lui: tắt thiết lập. Không cần gỡ bảng hay provider.

## 11. Đặt lại mã bot khi lộ

Theo trang https://bot.zaloplatforms.com/docs/authorize/, mã bot **không hết hạn cho tới khi chủ bot chủ động đặt lại**.

1. Trong **Zalo Bot Creator**, mở bot và đặt lại (tạo lại) mã bot. Tên nút trên ứng dụng chưa kiểm tra, xem trang tài liệu trên. Mã cũ
   hết hiệu lực ngay.
2. Từ lúc đó tới khi cập nhật mã mới, tin vào nhóm Zalo bị lỗi 401. Quản trị nhận cảnh báo "Mã bot Zalo sai hoặc đã đặt lại"; Telegram
   không bị ảnh hưởng.
3. Dán mã mới vào **Service Providers → `xeca-zalo-bot` → `token`**, bấm **Test**, rồi bấm **Gửi tin thử** trên màn Quản trị.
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
| `modules/xeca-khovan/lib/zalo.js` | Thiết lập, lọc tin quan trọng, gửi, đếm theo tháng, cảnh báo 429 / 401, xếp job cho tin gửi thẳng |
| `modules/xeca-khovan/lib/notifier.js` | Kênh `zalo`; tin chốt bảng kê và `alertAdmins` xếp job Zalo; `claimAlert` nhận chu kỳ riêng |
| `modules/xeca-khovan/lib/queues.js` | `NOTIFY_ADAPTERS` thêm `zalo` (chỉ xếp khi đã bật) |
| `modules/xeca-khovan/lib/reminders.js` | Nhắc 15 phút và nhắc vận hành chưa đọc xếp job Zalo |
| `modules/xeca-khovan/models/kv.zalo.usage.js` | Bảng đếm; `status` / `save` / `test_send` cho màn Quản trị |
| `modules/xeca-khovan/views/settings.pug` | Khung "Nhóm Zalo vận hành" |
| `modules/xeca-khovan/index.js` | Thiết lập, bản ghi provider mặc định, đăng ký provider và model |
| `scripts/xk/zalo-bot-thu.js` | Script kiểm khả thi `me` / `nhom` / `gui` |
| `modules/xeca-khovan/test/test_zalo.js` | 33 kiểm thử với máy chủ Zalo giả (không gọi Zalo thật) |

## 14. Kiểm thử

`node --test modules/xeca-khovan/test/test_zalo.js` dùng một máy chủ HTTP cục bộ đóng vai Zalo. Các trường hợp:
- tắt thiết lập thì không xếp job và không gửi;
- bật thì `zalo` là job riêng;
- lọc theo `important` / `all`; chỉ gửi tin có mục tiêu nhóm XECA;
- nội dung giống Telegram nhưng không có ký tự thoát Markdown;
- tách tin dài (mỗi tin ≤ 2000 ký tự, đánh số, không mất chữ);
- 403 / 408 / 503 gửi lại giãn cách tăng dần;
- 429 / 401 / 400 / 404 / 410 / 422 / 423 không gửi lại;
- lỗi không lộ mã bot; lỗi mạng gửi lại được; giới hạn tốc độ;
- lỗi Zalo không làm Telegram gửi lặp hoặc thiếu;
- đếm tin theo tháng; 429 cảnh báo một lần mỗi ngày và không vào nhóm Zalo; 401 cảnh báo mã bot;
- cảnh báo Quản trị và nhắc 15 phút xếp job Zalo riêng với `jobId` cố định.

Toàn bộ bộ kiểm thử module trên máy phát triển ngày 22/12/2026: 427 kiểm thử, đạt 419. 6 kiểm thử lỗi do môi trường (bộ in Aspose không
chạy trên máy Mac, thiếu `config/dev.js`); các kiểm thử này cũng lỗi y như vậy trước khi sửa.

Chưa thử trên lab: bật thiết lập với bot thật và nhóm thử, rồi làm một đơn chặng 1 đi qua các bước có tin quan trọng.
