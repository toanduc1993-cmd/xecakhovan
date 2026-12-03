# Đặc tả Gói B – Bảng kê tháng (YC3-09)

| Mục | Nội dung |
|---|---|
| Căn cứ | XECA-KV-YCBS-03-XK01 phiên bản 1.2, mục 3 |
| Kho mã | `xecakhovan`, chỉ trong `modules/xeca-khovan/` |
| Trạng thái | **Đã duyệt ngày 01/12/2026** kèm các quyết định ở mục 9. **Đã làm ngày 01/12/2026**, chưa commit |
| Ngày viết | 01/12/2026 |
| Thứ tự ưu tiên | (a) lập bảng kê kỳ trước theo giờ Việt Nam, tự bù khi lỡ ngày → (b) phạm vi xem theo từng đối tác → (c) kỳ tạm tính của tháng hiện tại → cột, lọc, xuất Excel → thông báo khi chốt |

## 1. Kết quả kiểm chứng sáu nguyên nhân ở mục 3.2

Đường dẫn tính từ `modules/xeca-khovan/`.

| Số | Kết luận | Bằng chứng trong mã |
|---|---|---|
| 1 | **Đúng.** Vai trò "XECA - Vận hành đối tác" không có `kv_statement_partner`; chỉ "XECA - Đối tác xem" có. `_relations()` trả mảng rỗng nên `search()` trả rỗng, kể cả sau ngày 01 | `lib/roles.js` dòng 11 (`OPS_3PL` = `kv_view`, quyền bước, `kv_b16_manage_trip`, `kv_price_partner`), dòng 34; `models/kv.statement.js` dòng 33–42 |
| 2 | **Đúng.** Chỉ lập bảng kê cho kỳ trước, không có kỳ của tháng đang chạy | `lib/billing.js` dòng 181–183 |
| 3 | **Khác tài liệu.** `app.js` dòng 6 và `config/index.js` dòng 5 ép `process.env.TZ = 'Asia/Ho_Chi_Minh'` trước mọi `require`, không cho biến môi trường ghi đè. Tiến trình nền chạy chung tiến trình `app.js` (`index.js` dòng 274 gọi `worker.listen`). Đã thử: `TZ=UTC node`, đặt lại `process.env.TZ` lúc chạy thì 18:30 ngày 30/11 giờ quốc tế cho `getDate() === 1`. Vậy **với mã hiện tại, điều kiện vẫn đúng lúc 01:30 ngày 01 giờ Việt Nam**. Đây không phải lý do của phản ánh ngày 30/11 (chưa tới ngày 01/12; tháng 10 chưa có lượt phí). Rủi ro còn lại có thật: (i) đúng hay sai phụ thuộc một biến toàn cục đặt ở nơi khác, kiểm thử và lệnh chạy tay không qua `app.js` sẽ tính sai; (ii) lỡ đúng lần chạy ngày 01 (máy chủ khởi động lại lúc 01:30, mất lịch lặp trong Redis) thì **không bao giờ bù** | `lib/billing.js` dòng 182–183, `worker.js` dòng 104–108 |
| 4 | **Đúng.** `search()` chỉ thêm điều kiện `relation IN (...)`, không lọc `party`: người có `kv_statement_partner` thấy bảng kê (gồm đơn giá) của mọi đối tác. "Phần thông tin" lấy mọi yêu cầu có `updated_at` trong tháng mà bị trả về kho hoặc có biên bản chênh lệch, không lọc chủ hàng hay đối tác | `models/kv.statement.js` dòng 39–43; `lib/billing.js` dòng 116–119 |
| 5 | **Đúng.** Bảng tổng hợp `kv_mv_charge_month` chỉ làm mới trong việc hằng ngày, khi lập bảng kê và khi chốt. Màn hình đọc thẳng bảng tổng hợp, không làm mới | `worker.js` dòng 44–48; `lib/billing.js` dòng 90–96, 127 |
| 6 | **Đúng.** Bảng chi tiết có 6 cột: Đơn, Ngày, Loại lượt, Kg, Đơn giá, Thành tiền. Bảng tổng hợp không có mã phiếu xuất kho, bưu điện nhận, số kiện. Chỉ có nút in của trình duyệt | `views/statements.pug` dòng 38–62, 35; `lib/schema.js` dòng 59–66 |

### 1.1. Phát hiện thêm, tài liệu chưa nêu

1. **Có thể lập trùng bảng kê.** Ràng buộc `UNIQUE(relation, party, period)` của `kv_statement` không chặn trùng khi `party` rỗng (PostgreSQL coi hai giá trị rỗng là khác nhau). `party` rỗng khi kho trung chuyển chưa có tên đối tác hoặc dòng điều chỉnh không ghi bên. Hiện chỉ lập một lần mỗi tháng nên ít lộ; khi chuyển sang **tự bù mỗi ngày** (yêu cầu 2) thì mỗi ngày sẽ thêm một dòng trùng. Phải sửa cùng lúc.
2. **Câu "Chưa có bảng kê" gây hiểu nhầm**: hiện cả khi do thiếu quyền, không phân biệt với "chưa có lượt phí".
3. `kv_charge.partner` lưu **tên** đối tác (chữ, lấy từ `kv_hub.partner` lúc ghi lượt). Phạm vi theo đối tác vì vậy so theo tên; đổi tên đối tác trên Lilog sẽ tách thành hai bên khác nhau. Không sửa trong gói này, chỉ ghi nhận.
4. `lib/calendar.js` (đếm 05 ngày làm việc để tự chấp thuận) cũng dựa vào giờ của tiến trình. Ngoài phạm vi gói B, chỉ ghi nhận.
5. **Máy hiện chưa có `node_modules`**, Node trên máy là 24.11 (dự án dùng 22). `npm run test:xeca-khovan` lúc này lỗi toàn bộ vì thiếu `ajv`, không phải do mã. Xem mục 9, câu hỏi 6.

## 2. Thiết kế

### 2.1. Ưu tiên (a): lập bảng kê kỳ trước theo giờ Việt Nam, tự bù

`lib/billing.js`:

- Thêm `vnPeriod(date)` (kỳ `YYYY-MM` theo giờ Việt Nam, tính bằng cộng 7 giờ vào giờ quốc tế, **không dùng** `getDate()`/`getMonth()`), `prevPeriod('YYYY-MM')`. Hàm `period()` hiện có giữ nguyên tên, gọi `vnPeriod`.
- Bỏ điều kiện `now.getDate() === 1`. `monthlyJob(db, now)` gọi `draftPending(pool, now)`:
  - làm mới bảng tổng hợp;
  - lấy các nhóm `(relation, party, period)` có lượt phí với `period < vnPeriod(now)`;
  - với mỗi nhóm: chưa có bảng kê hoặc bảng kê đang "Tạm tính" thì lập hoặc chuyển thành **Nháp**; đang Nháp thì cập nhật tổng; đã chốt, đã xác nhận, có khiếu nại, tự chấp thuận thì không đụng.
  - So khớp bên bằng `COALESCE(party, '')` và chạy trong một giao dịch có khoá `pg_advisory_xact_lock` (hai bản máy chủ cùng chạy không lập trùng), không dựa vào `ON CONFLICT` nữa (xem 1.1 mục 1).
- Phạm vi kỳ bù (đã duyệt): **mọi kỳ trước còn thiếu**, không chỉ tháng trước, nhưng **chỉ kỳ có lượt phí**; không đụng bảng kê đã chốt. Nhờ đó lỡ nhiều ngày, kể cả cả tháng, vẫn tự bù.
- **Sửa lỗi lập trùng khi ô bên để trống** (đã duyệt), sửa ở cả hai nơi:
  - *Bảng tổng hợp:* cột `party` đổi thành `COALESCE(..., '')`, nên mọi nhóm lượt phí đều có bên là một chuỗi, không còn giá trị rỗng kiểu `NULL`.
  - *Bảng `kv_statement`, phần mã:* (i) dòng mới luôn ghi `party` là chuỗi (chuỗi rỗng khi không xác định), không bao giờ `NULL`; (ii) không dùng `INSERT … ON CONFLICT` nữa (ràng buộc `UNIQUE(relation, party, period)` cũ không bắt được trùng khi `party` là `NULL`); thay bằng: khoá `pg_advisory_xact_lock` chung cho việc lập bảng kê, tìm dòng có sẵn bằng `relation = $1 AND COALESCE(party, '') = $2 AND period = $3 … FOR UPDATE`, có thì cập nhật, chưa có mới thêm. Hai bản máy chủ hoặc hai lần chạy liên tiếp đều chỉ ra một dòng.
  - *Bảng `kv_statement`, phần cấu trúc:* thêm chỉ mục duy nhất theo biểu thức `kv_statement_relation_party_period_unique ON kv_statement (relation, (COALESCE(party, '')), period)`, coi `NULL` và chuỗi rỗng là cùng một bên. Đây là lớp chặn cuối ở cơ sở dữ liệu. Tạo trong `lib/schema.js` bằng khối `DO`: **chỉ tạo khi bảng không có dòng trùng**; nếu đã có trùng thì không tạo, in cảnh báo (`RAISE WARNING`) và đồng bộ vẫn chạy tiếp.
  - *Dòng cũ đang để trống ô bên:* **không vá dữ liệu**. Nhờ tìm bằng `COALESCE(party, '')`, dòng cũ có `party` là `NULL` được nhận là bên rỗng và được cập nhật thay vì sinh dòng mới. Màn hình hiện bên rỗng là "Chưa xác định đối tác" hoặc "Chưa xác định chủ hàng"; chỉ Đối soát thấy những dòng này. Nếu truy vấn (4) ở mục 7 cho thấy **đã có** dòng trùng trên môi trường chính thức: Đối soát chọn dòng giữ lại, việc xoá dòng thừa là thao tác ghi dữ liệu làm tay, phải được duyệt riêng; chỉ mục duy nhất sẽ được tạo ở lần đồng bộ sau đó.
- `closeStatement`: chỉ chốt được bảng kê Nháp **và** kỳ nhỏ hơn kỳ hiện tại.
- `addAdjustment`: điều kiện "kỳ đã chốt" đổi thành `status NOT IN ('draft', 'provisional')`.

### 2.2. Ưu tiên (b): phạm vi xem theo từng đối tác

Tệp mới `lib/statement-scope.js`, hàm thuần (kiểm thử không cần cơ sở dữ liệu) và hàm nạp dữ liệu:

| Người dùng | Điều kiện | Thấy |
|---|---|---|
| Đối soát (`kv_billing`) | — | Tất cả |
| Quản trị (không có `kv_billing`, giữ đúng thiết kế hiện có) | — | Không xem bảng kê |
| Có `kv_statement_partner` | Tên đối tác của các kho trung chuyển người đó được gán: `kv_hub_user` → `kv_hub.partner` | `relation = 'xeca_partner' AND party IN (tên đối tác)` |
| Có `kv_statement_btcom` | Chủ hàng được gán: `wh_storer_user` | `relation = 'btcom_xeca' AND party IN (mã chủ hàng)` |
| Có cả hai quyền | — | Hợp hai điều kiện trên |
| Có quyền nhưng chưa gán kho hoặc chủ hàng | — | Không thấy gì |

- `models/kv.statement.js`: `search()` thêm điều kiện phạm vi bằng bộ lọc `|`/`&` của ORM (`core/db/utils.js` đã hỗ trợ). `read`, `lines`, `close`, `confirm`, `feedback` đều đi qua `_visible()` → `search()` nên cùng phạm vi.
- `_assertCounterpart` giữ kiểm quyền như cũ; phạm vi đã do `_visible()` bảo đảm.
- "Phần thông tin" (`statementLines`): lọc theo **bên của bảng kê**: quan hệ đối tác thì `kv_request.hub` thuộc kho có `partner = party`; quan hệ BTCOM thì `kv_request.owner = party`. Kỳ tính theo giờ Việt Nam như cũ.
- `lib/roles.js`: thêm `kv_statement_partner` vào `OPS_3PL` (vai trò "Vận hành đối tác": xem, xác nhận, khiếu nại). `ensureRoles` chỉ bổ sung quyền thiếu nên khởi động lại là có, không cần làm tay.
- **Ảnh hưởng người dùng hiện có:** tài khoản "Đối tác xem" chưa được gán kho trung chuyển sẽ **không còn thấy** bảng kê nào (hiện đang thấy của mọi đối tác). Phải gán trước khi phát hành (mục 7).

### 2.3. Ưu tiên (c): kỳ tạm tính của tháng hiện tại

- Trạng thái mới của `kv_statement.status`: `provisional`, hiển thị "Tạm tính". Cột là `VARCHAR(20)`, không đổi bảng.
- Việc nền mới `kv-statement-refresh` (`lib/queues.js`, `worker.js`), lặp **mỗi 2 phút**, chỉ một bản chạy nhờ `jobId` cố định như việc quét SLA:
  1. làm mới bảng tổng hợp theo cách không chặn người đọc (mục 2.3.1);
  2. lập hoặc cập nhật dòng `provisional` cho mọi bên có lượt phí trong `vnPeriod(now)`.
  
  Lượt vừa ghi ở bước 18 xuất hiện trong tối đa khoảng 2 phút, trong giới hạn 5 phút của yêu cầu.

#### 2.3.1. Làm mới bảng tổng hợp không chặn người đang đọc

- **Lệnh:** `REFRESH MATERIALIZED VIEW CONCURRENTLY kv_mv_charge_month`. PostgreSQL tính kết quả mới ở bên cạnh rồi so và ghi phần khác vào bảng tổng hợp; trong lúc đó chỉ giữ khoá mức `EXCLUSIVE`, **không xung đột với khoá đọc** `ACCESS SHARE` của câu `SELECT`. Người đang mở màn hình, đang xuất Excel vẫn đọc được bản cũ cho tới khi làm mới xong. Lệnh làm mới thường (không `CONCURRENTLY`, như mã hiện nay) giữ khoá `ACCESS EXCLUSIVE` và chặn mọi câu đọc, nên **bỏ hẳn**, kể cả ở `draftStatements` và `closeStatement`.
- **Điều kiện bắt buộc:** bảng tổng hợp phải có chỉ mục duy nhất trên mọi dòng: `(charge, relation)` (mỗi lượt phí tách đúng hai dòng theo quan hệ, dòng điều chỉnh cũng có mã lượt riêng). Thiếu chỉ mục này (cơ sở dữ liệu chưa đồng bộ) thì lệnh báo lỗi: việc nền ghi nhật ký lỗi và bỏ qua lần đó, **không** quay về lệnh làm mới thường.
- **Không chồng nhau:** hai lệnh `CONCURRENTLY` cùng lúc sẽ chờ nhau (không chặn người đọc nhưng tốn tài nguyên). Hàm `refreshMv` bọc bằng `pg_try_advisory_lock` riêng: đang có lần làm mới khác (việc 2 phút, việc hằng ngày, Đối soát bấm chốt) thì lần sau bỏ qua; riêng khi chốt bảng kê thì chờ khoá để số liệu chốt là số mới nhất.
- **Giới hạn thời gian:** đặt `SET LOCAL lock_timeout = '5s'` và `statement_timeout = '60s'` cho giao dịch làm mới để không treo nếu đang có thao tác cấu trúc bảng.
- **Ngoại lệ một lần:** lúc phát hành, lệnh đồng bộ bảng xoá và tạo lại bảng tổng hợp (mục 3), giữ khoá chặn trong vài giây. Chỉ xảy ra một lần khi chạy `setup.js db --sync`.
- Tạm tính **không chốt được, không xác nhận được, không khiếu nại được** (chặn ở `closeStatement` và `respond`, ẩn nút trên màn hình).
- Sang tháng mới, dòng tạm tính của tháng cũ giữ trạng thái Tạm tính tới khi việc hằng ngày chuyển thành Nháp (mục 2.1).
- Vẫn đọc qua bảng tổng hợp, đúng quy tắc trong `CLAUDE.md`.

### 2.4. Cột, lọc, xuất Excel, màn hình rỗng (yêu cầu 5, 6, 7)

- **Bảng tổng hợp** `kv_mv_charge_month` (giữ tên để không phải sửa `scripts/xk/reset-prod-data.js`, nằm ngoài phạm vi được sửa) thêm cột: `source_inv_code` (mã phiếu xuất kho Lilog), `drop_name` (`drop_point->>'name'`, bưu điện nhận), `occurred_date` (ngày giao theo giờ Việt Nam). `party` đổi thành `COALESCE(..., '')`.
- **Số kiện** (đã quyết định): cột có trên màn hình và tệp Excel nhưng **để trống**, không dùng công thức tạm, không thêm cột vào `kv_charge`. Gói C sẽ ghi số kiện và điền cột này.
- **Cột màn hình và tệp Excel, cùng thứ tự:** ngày giao; mã yêu cầu; mã phiếu xuất kho Lilog; bưu điện nhận; loại lượt (giao thành công, giao lại từ lần 2, trả về kho, điều chỉnh); số kiện; khối lượng tính phí (kg); đơn giá; thành tiền; ghi chú. **Dòng tổng:** số lượt (không tính dòng điều chỉnh), tổng khối lượng, tổng tiền, số tiền bằng chữ.
- **Lọc**: từ ngày, đến ngày, loại lượt, tìm theo mã yêu cầu hoặc mã phiếu. Lọc **ở máy chủ** trong `statementLines(pool, st, filters)`; màn hình và tệp Excel gọi cùng một hàm nên khớp từng dòng.
- **Xuất Excel**: tệp mới `lib/statement-export.js` dựng dòng (hàm thuần, có kiểm thử) và tạo `.xlsx` bằng `aspose.cells.node`, **thư viện đã có** (`package.json`, đang dùng ở `modules/route/lib/line_template.js`). Đường dẫn mới `GET /statements/:id/export.xlsx?from=&to=&kind=&q=` trong `index.js`, mở model dưới tài khoản người gọi nên cùng phạm vi. Giữ nút in.
- **Màn hình rỗng**: thêm phương thức `kv.statement.summary()` trả `{current_period, statements}` (giữ `list()` như cũ). Không có dòng nào của tháng hiện tại thì ghi: "Tháng MM/YYYY chưa có lượt giao nào tính phí. Bảng kê tạm tính cập nhật ngay khi có đơn giao xong; bảng kê chính thức lập ngày 01 tháng sau."

### 2.5. Đơn giá (yêu cầu 8)

Đã rà: đơn giá dịch vụ chỉ xuất hiện ở `kv.tariff` (đã lọc theo `kv_price_btcom`/`kv_price_partner`), `kv.charge` (chỉ `kv_billing` đọc được) và bảng kê. Dòng bảng kê chỉ mang đơn giá của **đúng quan hệ** của bảng kê đó; cộng với phạm vi ở 2.2 là đủ. Tệp Excel dựng từ cùng dòng nên cũng vậy. Bổ sung kiểm thử khẳng định dữ liệu trả về và tệp xuất của bảng kê đối tác không có khoá hay giá trị đơn giá BTCOM, và ngược lại.

### 2.6. Thông báo khi chốt (yêu cầu 9)

- `lib/notifier.js`: hàm mới `notifyStatementClosed(db, st)`, gọi sau khi chốt: gửi Telegram vào nhóm của bên liên quan (đối tác: `kv_hub.telegram_chat` của mọi kho có `partner = party`; BTCOM: `kv_owner.telegram_chat` của chủ hàng) và nhóm XECA. Nội dung: kỳ, tổng tiền, hạn phản hồi = thời điểm chốt cộng 05 ngày làm việc (`lib/calendar.js`). Không có thông tin cá nhân.
- **Chuông trên trang web: không làm trong đợt này** (đã quyết định). Không đổi bảng `kv_notice`.

### 2.7. Cách tính từ 01/12/2026 (quyết định Ban sản phẩm, thay thế cách tính cũ)

Quyết định này **thay thế** cách tính "lượt phí chính ở bước 18" của YCBS-01 §6.3 / SPEC-ycbs01 §7.3 và mọi câu trái với nó trong tài liệu yêu cầu (vd tiêu chí 3.5 mục 1 "các đơn đã giao", mục 3 "hoàn tất bước 18").

**Quy tắc**

| Số | Quy tắc | Cách làm trong mã |
|---|---|---|
| 1 | Lượt phí chính phát sinh ở **bước 12 chặng 1** (`stock_in`, nhập kho trung chuyển) | `lib/state-machine.js` `stockInGuard` trả `charge: {kind: 'stock_in'}`; `lib/transition.js` ghi lượt phí trong cùng giao dịch như ở bước 18 (không đổi `transition.js`) |
| 2 | Khối lượng = Σ(số thực nhập × kg/đơn vị), làm tròn 0,1 kg; dòng số 0 (thiếu, hỏng, hết hạn) không tính | `billing.weightOf(lines, cpLines)`; ở bước 12 dòng hỏng và hết hạn đã được ghi số 0 (`stockInGuard`), dòng thiếu ghi số thực nhập. Khối lượng 0 thì không ghi lượt |
| 3 | Kỳ theo thời điểm nhập kho, giờ Việt Nam | `clock.at` của bước 12 (giờ máy khách nếu lệch trong ngưỡng, ngược lại giờ máy chủ) → `vnPeriod` |
| 4 | Hai quan hệ trên cùng khối lượng: BTCOM – XECA theo chủ hàng, XECA – đối tác theo đối tác của kho trung chuyển; đơn giá hiệu lực tại thời điểm nhập kho | `recordCharge` dùng `hub.partner` của yêu cầu chặng 1 và `priceAt(…, at)` |
| 5 | Bước 18 giao thành công **không** sinh lượt phí | Máy trạng thái vẫn trả `charge: {kind: 'delivered'}` (để giữ cách đếm `delivery_attempts` cho "giao lại từ lần 2"); `billing.CHARGEABLE.delivered = false` nên không ghi |
| 6 | Giữ lượt phụ ở bước 18: giao lại từ lần 2, trả về kho | `billing.CHARGEABLE = {stock_in: true, delivered: false, redelivery: true, returned: true}` — bật / tắt từng loại bằng một dòng, có kiểm thử. Không đưa thành thiết lập trên giao diện để tránh đổi giữa kỳ làm bảng kê không nhất quán |
| 7 | Ghi trong giao dịch của bước 12; một yêu cầu chặng 1 chỉ một lượt nhập kho | `INSERT … WHERE NOT EXISTS (lượt stock_in của yêu cầu)` + chỉ mục duy nhất `kv_charge_stock_in_unique ON kv_charge (request) WHERE kind = 'stock_in'` làm lớp chặn cuối. Gửi lại thao tác (cùng `op_id`) không chạy lại giao dịch |

**Màn hình và tệp Excel**

- Loại lượt mới `stock_in` = "Nhập kho trung chuyển".
- Cột (màn hình và tệp, cùng thứ tự): ngày; mã yêu cầu; loại lượt; số tờ khai gửi hàng; mã phiếu chuyển kho Lilog; kho trung chuyển; mã phiếu xuất kho Lilog; bưu điện nhận; số kiện (trống tới Gói C); khối lượng tính phí; đơn giá; thành tiền; ghi chú. Dòng nhập kho điền số tờ khai, mã phiếu chuyển kho, kho trung chuyển; "mã phiếu xuất kho" và "bưu điện nhận" chỉ điền cho lượt phụ ở bước 18.
- Bảng tổng hợp thêm cột `leg`, `tokhai_no` (tờ khai chưa huỷ mới nhất của yêu cầu), `hub_name`; dấu hiệu bản cũ đổi thành "thiếu cột `tokhai_no`".
- **Phần thông tin** (không tính tiền): các dòng thiếu / hỏng / hết hạn ở bước 12 trong kỳ (theo thời điểm nhập kho, giờ Việt Nam), lọc theo bên của bảng kê, kèm số biên bản chênh lệch bước 12: mã yêu cầu, mã hàng, tên hàng, số thực nhập, tình trạng, lý do, số biên bản.

**Vô hiệu lượt phí — giữ nguyên tắc `kv_charge` chỉ thêm, không sửa**

- Không xoá, không sửa dòng cũ. Vô hiệu một lượt = **thêm một dòng** `kind = 'void'` trỏ tới lượt đó qua cột mới `voids` (UUID), khối lượng và tiền bằng 0, `note` ghi lý do, `created_by` ghi người / lệnh chạy, `period` bằng kỳ của lượt bị vô hiệu.
- Bảng tổng hợp bỏ dòng `void` và mọi lượt có dòng `void` trỏ tới. Chỉ mục duy nhất `kv_charge_void_unique ON kv_charge (voids) WHERE kind = 'void'`: mỗi lượt vô hiệu tối đa một lần.
- Không dùng bảng riêng: `scripts/xk/reset-prod-data.js` (ngoài phạm vi sửa) xoá theo danh sách bảng cố định, bảng mới có khoá ngoại tới `kv_charge` sẽ làm lệnh đó lỗi.

**Lệnh chuyển đổi dữ liệu đã có** — `modules/xeca-khovan/scripts/ycbs03-convert-charges.js` (logic ở `lib/charge-convert.js`)

- Mặc định chạy thử (làm trong một giao dịch rồi huỷ); `--apply` mới ghi. Từ chối chạy nếu không có `--apply` mà lại có tham số lạ.
- Tạo lượt `stock_in` cho mọi yêu cầu chặng 1 có mốc bước 12 `stock_in` từ **01/11/2026 00:00 giờ Việt Nam** (quyết định 03/12/2026: tính từ đầu tháng 11/2026; bản `ycbs03-rc.1` dùng mốc 17/11/2026 — sửa ở `ycbs03-rc.2`) mà chưa có lượt nhập kho: khối lượng từ số thực nhập ở dòng mốc bước 12, thời điểm = thời điểm `clock.at` của mốc, kỳ theo giờ Việt Nam, đơn giá hiệu lực tại thời điểm đó. Không ghi chú trên dòng tạo ra (ghi chú hiện trên bảng kê gửi đối tác và BTCOM); dấu vết ở cột `created_by` = `ycbs03-convert` (quyết định 01/12/2026).
- Vô hiệu mọi lượt `delivered` chưa vô hiệu thuộc kỳ chưa chốt (ghi chú "YCBS-03 01/12/2026: giao thành công không còn tính phí").
- **Không đụng kỳ đã chốt:** lượt (tạo mới hoặc vô hiệu) mà kỳ đó có bảng kê ở trạng thái khác Tạm tính / Nháp cho **một trong hai** quan hệ của lượt thì bỏ qua và in vào danh sách "bỏ qua".
- Chạy lại cho cùng kết quả: điều kiện "chưa có lượt nhập kho", "chưa vô hiệu" + hai chỉ mục duy nhất.
- Sau khi ghi: làm mới bảng tổng hợp, cập nhật tổng của bảng kê Nháp / Tạm tính (bảng kê không còn lượt nào về 0).
- Giữ mốc cố định 01/11/2026 thay vì chỉ dựa vào "kỳ chưa chốt": kỳ không có bảng kê nào cũng bị coi là chưa chốt, nên bỏ mốc sẽ tạo lượt phí ngược cho mọi mốc bước 12 của tháng 10/2026 trở về trước. Mốc từ 01/11/2026 thuộc kỳ đã chốt vẫn bỏ qua như dưới.
- In: mốc nhập kho đang dùng; số lượt tạo, số lượt vô hiệu, số bỏ qua; số lượt và tổng kg nhập kho còn hiệu lực theo từng kỳ (gồm lượt đã có trước); với từng kỳ, từng quan hệ, từng bên: số lượt, tổng kg, tổng tiền **trước và sau**.
- Trên môi trường chính thức do đội triển khai chạy theo ghi chú phát hành, **ngay sau** khi phát hành (mã cũ còn chạy thì vẫn ghi lượt giao thành công). Đối soát **không chốt kỳ 11/2026 trước khi chạy** lệnh này, nếu không kỳ đó giữ cách tính cũ.

**Thay đổi bảng dữ liệu thêm** (ngoài mục 3): cột `kv_charge.voids UUID` (để trống được); hai chỉ mục duy nhất một phần ở trên; bảng tổng hợp tạo lại lần nữa (thêm `leg`, `tokhai_no`, `hub_name`, bỏ lượt bị vô hiệu).

**Kiểm thử** — nhập đủ; nhập thiếu một phần; có dòng số 0; nhập kho lúc 23:30 ngày cuối tháng giờ Việt Nam; giao thành công ở bước 18 không sinh lượt; giao lại lần 2 và trả về kho vẫn sinh lượt phụ; một yêu cầu không có hai lượt nhập kho; lệnh chuyển đổi chạy thử không ghi, chạy hai lần không trùng, không đụng kỳ đã chốt; mốc nhập kho đúng 00:00 ngày 01/11/2026 giờ Việt Nam có lượt, 23:59:59 ngày 31/10 không có.

## 3. Thay đổi bảng dữ liệu

| Đối tượng | Thay đổi | Cách tạo | Mất dữ liệu? |
|---|---|---|---|
| `kv_charge` | **Không đổi cột** (cột số kiện để Gói C) | — | — |
| `kv_mv_charge_month` | Tạo lại với cột mới. Trong `lib/schema.js` (`EXTRA.kv_charge`): khối `DO` xoá bảng tổng hợp **chỉ khi thiếu cột `source_inv_code`**, rồi `CREATE MATERIALIZED VIEW IF NOT EXISTS` | `setup.js db --sync -M xeca-khovan` | Không: đây là bảng dẫn xuất, tạo lại từ `kv_charge` |
| Chỉ mục | `kv_mv_charge_month (charge, relation)` duy nhất (cần cho làm mới không khoá); giữ chỉ mục `(period, relation, party)` | Như trên | Không |
| `kv_statement` | Không đổi cột. Thêm giá trị trạng thái `provisional`. Thêm chỉ mục duy nhất theo biểu thức `(relation, COALESCE(party, ''), period)`, chỉ tạo khi chưa có dòng trùng (mục 2.1) | `lib/schema.js`, khối `DO` | Không |

**Kết quả chạy thử ngày 01/12/2026** trên `xeca_khovan_test` ở máy (Node 22.16): với mã hiện tại không có thay đổi nào; với thay đổi của mục này (làm thử trên bản chép ở thư mục nháp, chưa sửa kho mã) chỉ có bốn lệnh của `kv.charge`: khối `DO` xoá bảng tổng hợp cũ, tạo lại bảng tổng hợp, tạo chỉ mục duy nhất `(charge, relation)`, tạo lại chỉ mục `(period, relation, party)`. Không thêm, không xoá cột của bảng nào. Bốn lệnh đã chạy thử trong một giao dịch rồi huỷ: chạy được, kể cả `REFRESH MATERIALIZED VIEW CONCURRENTLY`.

`ensureSchema` khi `--dryrun` hiện chỉ báo theo tên đối tượng; thêm cho mỗi lệnh trong `EXTRA` một câu kiểm "còn thiếu không" để chế độ chạy thử in đúng khối `DO` tạo lại bảng tổng hợp. Trước khi đồng bộ sẽ chạy `node scripts/setup.js db --sync -M xeca-khovan --dryrun` **trên cơ sở dữ liệu `xeca_khovan_test` ở máy** và gửi kết quả để duyệt.

## 4. Thiết lập và quyền mới

| Loại | Tên | Ghi chú |
|---|---|---|
| Quyền mới | Không có | Quản trị không xem bảng kê; chỉ Đối soát thấy tất cả |
| Quyền thêm vào vai trò | `kv_statement_partner` → "XECA - Vận hành đối tác" | Tự bổ sung khi khởi động |
| Việc nền mới | `kv-statement-refresh`, mỗi 2 phút | Không cần cấu hình |
| Thiết lập | Không có | — |

## 5. Tệp sẽ sửa (đều trong `modules/xeca-khovan/`)

| Tệp | Việc |
|---|---|
| `lib/billing.js` | `vnPeriod`, `prevPeriod`, `draftPending`, `upsertProvisional`, `monthlyJob` mới, lọc và phạm vi "Phần thông tin", làm mới không chặn người đọc, chặn chốt và phản hồi kỳ tạm tính |
| `lib/statement-scope.js` (mới) | Phạm vi xem bảng kê |
| `lib/statement-export.js` (mới) | Dựng dòng và tệp `.xlsx` |
| `lib/schema.js` | Bảng tổng hợp mới, chỉ mục duy nhất, kiểm khi chạy thử |
| `models/kv.statement.js` | Phạm vi trong `search`, `summary`, `lines(id, filters)` |
| `lib/roles.js`, `auth.js` | Quyền và vai trò (mục 4) |
| `lib/queues.js`, `worker.js` | Việc làm mới 2 phút; việc hằng ngày gọi `draftPending` |
| `lib/notifier.js` | `notifyStatementClosed` |
| `index.js` | Thêm `summary` vào danh sách gọi từ web; đường dẫn xuất Excel |
| `views/statements.pug` | Trạng thái Tạm tính, cột mới, bộ lọc, nút "Xuất Excel", câu màn hình rỗng, ẩn nút với kỳ tạm tính |
| `test/` | Kiểm thử ở mục 6 |

Không sửa `Dockerfile`, `deploy/`, `scripts/`, mô-đun kế thừa, không đổi trạng thái yêu cầu vận chuyển.

## 6. Kiểm thử

### 6.1. Kiểm thử đơn vị (`node:test`, cơ sở dữ liệu giả, chạy bằng `npm run test:xeca-khovan`)

| Tệp | Nội dung |
|---|---|
| `test/test_billing_period.js` (mới) | Đặt `process.env.TZ = 'UTC'` đầu tệp. `vnPeriod('2026-11-30T18:30:00Z') = '2026-12'`; `prevPeriod('2026-01') = '2025-12'`; logic lập và cập nhật bảng kê trên cơ sở dữ liệu giả |
| `test/it_statement.js` (mới, cơ sở dữ liệu thật `*_test`) | **Tiêu chí 4**: chạy việc hằng ngày với đồng hồ 01:30 ngày 01/12/2026 giờ Việt Nam, tiến trình đặt giờ quốc tế: bảng kê 2026-11 trạng thái Nháp; chạy lại ngày 02/12 không thêm dòng; bảng kê đã chốt không bị đụng; lỡ ngày 01 thì ngày 05 vẫn lập. **Lập trùng:** chạy lập bảng kê hai lần liên tiếp cho cùng kỳ với bên để trống, kết quả một dòng; có sẵn dòng cũ `party` là `NULL` thì vẫn một dòng; chỉ mục duy nhất theo biểu thức chặn thêm dòng trùng. **Tiêu chí 2, 3, 5, 6** trên dữ liệu thật |
| `test/test_statement_scope.js` (mới) | **Tiêu chí 2**: đối tác Sao Nghệ chỉ thấy bảng kê Sao Nghệ; đối tác thứ hai không thấy bảng kê nào của Sao Nghệ, kể cả "Phần thông tin"; người BTCOM chỉ thấy chủ hàng mình; Đối soát thấy tất cả; Quản trị không thấy bảng kê nào; có quyền mà chưa gán kho thì không thấy gì |
| `test/test_statement_lines.js` (mới) | Lọc ngày, loại lượt, tìm mã; dòng tổng; chặn chốt, xác nhận, khiếu nại kỳ tạm tính; **tiêu chí 5**: dòng xuất Excel trùng dòng màn hình; **tiêu chí 6**: dữ liệu bảng kê đối tác không chứa đơn giá BTCOM và ngược lại. Phần tạo tệp `.xlsx` bỏ qua khi máy chỉ có bản giả của `aspose.cells.node` |
| `test/test_roles.js` (bổ sung) | "Vận hành đối tác" có `kv_statement_partner`; Quản trị không có `kv_billing`, `kv_statement_btcom`, `kv_statement_partner` |
| `test/test_schema.js` (mới) | Lệnh của `kv_charge` có khối tạo lại bảng tổng hợp, chỉ mục duy nhất `(charge, relation)`, chạy lại nhiều lần không lỗi (kiểm trên chuỗi lệnh) |

### 6.2. Kiểm thử tích hợp (chỉ trên `xeca_khovan_test` ở máy)

`test/it_flow.js` (sửa bài bảng kê cũ: tháng đang chạy là Tạm tính, tháng sau mới thành Nháp; người xem phía đối tác phải được gán kho) và `test/it_statement.js` (mới). Hai tệp cùng ghi bảng `kv_*` nên **phải chạy tuần tự**: `SA_CONFIG=xeca-test XK_PG_DB=xeca_khovan_test node --test --test-concurrency=1 modules/xeca-khovan/test/it_*.js` (lệnh `npm run test:xeca-khovan:it` chạy song song các tệp). Cả hai tự từ chối nếu cơ sở dữ liệu không phải `*_test`. Trên Mac lõi nạp Aspose khi kết nối nên chạy trong vùng chứa (mục 6.3).

### 6.3. Vùng chứa Linux để chạy thật in chứng từ và xuất Excel

Aspose.Cells chỉ có bản Linux x64, nên in PDF và tạo tệp `.xlsx` **không chạy thật được trên máy Mac**. Kiểm thử in và xuất tệp chạy trong vùng chứa dựng từ chính `Dockerfile` của dự án, không dùng bản giả. Môi trường này dùng tiếp cho Gói A.

```bash
# dựng ảnh (nền tảng linux/amd64, giống máy chủ chính thức)
docker build --platform linux/amd64 -t xeca-khovan:local-test .
# chạy kiểm thử: gắn thư mục mô-đun đang sửa đè lên bản trong ảnh; cơ sở dữ liệu thử ở máy qua host.docker.internal
docker run --rm --platform linux/amd64 \
  -v "$PWD/modules/xeca-khovan:/app/modules/xeca-khovan" \
  -v "<tệp cấu hình thử, host = host.docker.internal>:/app/config/xeca-test.js:ro" \
  -e SA_CONFIG=xeca-test -e XK_PG_DB=xeca_khovan_test \
  xeca-khovan:local-test sh -c 'node --test --test-concurrency=1 modules/xeca-khovan/test/test_*.js modules/xeca-khovan/test/it_*.js'
```

Tệp cấu hình cho vùng chứa là bản chép của `config/xeca-test.js`, chỉ đổi `host` thành `host.docker.internal`, đặt ngoài kho mã. `it_*.js` vẫn tự từ chối nếu cơ sở dữ liệu không phải `*_test`.

### 6.4. Chạy tay bằng bộ giả lập Lilog

Theo `docs/xeca/HUONG_DAN_TEST_INTEG_XECA.md`: chặng 1 rồi chặng 2 tới bước 18 cho hai kho trung chuyển thuộc hai đối tác; đăng nhập `demo.vanhanh-doitac` (đối tác 1) và một tài khoản đối tác 2: kiểm **tiêu chí 1, 2, 3, 5, 6**. Tiêu chí 1 về số liệu thật (đơn từ 17/11/2026, giá 1.400 đồng) chỉ nghiệm thu được trên môi trường chính thức sau phát hành.

## 7. Việc làm tay

**Trước khi sửa mã (mục 3.4 của tài liệu, chỉ đọc, người có quyền trên môi trường chính thức chạy):**

```sql
-- (1) lượt phí theo kỳ
SELECT period, partner, count(*) AS so_luot, sum(weight_kg) AS tong_kg FROM kv_charge GROUP BY period, partner ORDER BY period, partner;
-- (1b) đơn đã qua bước 18 mà chưa có lượt phí (nếu có: lỗi ghi lượt phí, xử lý trước)
SELECT r.code FROM kv_request r
 WHERE EXISTS (SELECT 1 FROM kv_checkpoint cp WHERE cp.request = r.id AND cp.step = 18)
   AND NOT EXISTS (SELECT 1 FROM kv_charge c WHERE c.request = r.id);
-- (2) việc ngày 01/12 đã lập bảng kê 2026-11 chưa (kiểm trực tiếp nguyên nhân 3)
SELECT relation, party, period, status, total, created_at FROM kv_statement ORDER BY period, relation, party;
-- (3) bảng giá đang hiệu lực
SELECT relation, party, price_per_kg, valid_from, valid_to FROM kv_tariff ORDER BY relation, valid_from;
-- (4) bên rỗng (nguy cơ lập trùng) và bảng kê trùng
SELECT count(*) FROM kv_charge WHERE partner IS NULL OR owner IS NULL;
SELECT relation, COALESCE(party, ''), period, count(*) FROM kv_statement GROUP BY 1, 2, 3 HAVING count(*) > 1;
-- (5) tài khoản sẽ mất quyền xem nếu chưa gán kho trung chuyển
SELECT a.username, r.name FROM account a JOIN account_role ar ON ar.user_id = a.id JOIN role r ON r.id = ar.role_id
 WHERE r.name IN ('XECA - Đối tác xem', 'XECA - Vận hành đối tác')
   AND NOT EXISTS (SELECT 1 FROM kv_hub_user hu WHERE hu.party = a.party_id);
```

Múi giờ: trong pod `xeca-khovan`, `node -e "console.log(new Date().toString())"` (dự kiến giờ quốc tế, vì chỉ `app.js` ép giờ Việt Nam) và `SHOW timezone` trên PostgreSQL.

**Ghi chú phát hành (gửi đội triển khai), bắt buộc làm TRƯỚC khi phát hành:**

- Gán kho trung chuyển (màn hình *Kho trung chuyển* → thành viên) cho **mọi tài khoản có vai trò "XECA - Đối tác xem"**. Tài khoản chưa gán sẽ không còn thấy bảng kê nào sau phát hành. Danh sách cần gán lấy từ truy vấn (5) ở trên. Làm tương tự cho tài khoản "XECA - Vận hành đối tác".
- Kiểm tài khoản "XECA - BTCOM xem" đã được gán chủ hàng.
- **Phát hành ngoài giờ làm việc (trước 07:00 hoặc sau 19:00)** vì việc tạo lại bảng tổng hợp chặn màn hình bảng kê vài giây.
- Chạy truy vấn (4); nếu có bảng kê trùng thì báo Đối soát trước (xem mục 2.1). Lệnh đồng bộ vẫn chạy được, chỉ chưa tạo chỉ mục duy nhất.

**Cách quay lui nếu phát hành lỗi:**

1. Đưa máy chủ về ảnh trước: `deploy/gcp/deploy.sh --rollback`.
2. **Không cần hoàn tác cấu trúc bảng.** Bảng tổng hợp mới chỉ thêm cột và đổi bên rỗng thành chuỗi rỗng; mã cũ đọc được (`SELECT *`, so `COALESCE(party, '')`). Hai chỉ mục mới không ảnh hưởng mã cũ. Mã cũ vẫn làm mới bảng tổng hợp bằng lệnh thường (chặn người đọc vài giây mỗi đêm như trước).
3. **Gỡ quyền `kv_statement_partner` khỏi vai trò "XECA - Vận hành đối tác"** trên màn hình Vai trò. Mã cũ chỉ bổ sung quyền, không gỡ; nếu để nguyên thì với mã cũ (không lọc theo bên) Vận hành đối tác thấy bảng kê và đơn giá của **mọi** đối tác.
   Kiểm cả các vai trò khác bằng truy vấn (Q1) của ghi chú phát hành đợt 1, mục Q.3. "XECA - Quản trị" / "XECA - Hỗ trợ" từng bị thêm quyền này do lỗi chuyển
   `kv_manage` (sửa trong đợt 1, `SPEC-xeca-khovan-v1.md` §8b.5): bản đợt 1 đã gỡ, ảnh cũ không thêm lại. Gỡ xong, buộc tài khoản liên quan đăng nhập lại (mục Q.5).
4. Dòng bảng kê trạng thái "Tạm tính" (`provisional`): mã cũ không biết trạng thái này (hiện chữ `provisional`, không chốt được) và ngày 01 không chuyển chúng thành Nháp. Xoá chúng: `DELETE FROM kv_statement WHERE status = 'provisional'`. Đây là số liệu dẫn xuất, không có phản hồi gắn kèm (phản hồi chỉ gắn bảng kê đã chốt), mã cũ sẽ lập lại Nháp ngày 01. Là thao tác ghi trên môi trường chính thức nên cần người có thẩm quyền duyệt khi làm.
5. Nếu việc lập Nháp của kỳ trước bị lỡ trong lúc chạy mã cũ: Đối soát gọi lại sau khi phát hành lại bản mới (bản mới tự bù).

**Sau khi phát hành:**

1. `node scripts/setup.js db --sync -M xeca-khovan --dryrun`, đọc kết quả, rồi chạy không `--dryrun` (tạo lại bảng tổng hợp, thêm chỉ mục duy nhất; không đổi cột bảng nào).
2. Khởi động lại để vai trò tự bổ sung quyền; kiểm vai trò "Vận hành đối tác" có "Xác nhận bảng kê XECA – đối tác".
3. Gán mọi tài khoản "Đối tác xem", "Vận hành đối tác" vào kho trung chuyển của đối tác mình; tài khoản BTCOM vào chủ hàng. Dùng kết quả truy vấn (5).
4. Ghép nhóm Telegram của kho trung chuyển và chủ hàng (gói G việc 1) để nhận tin chốt bảng kê.
5. Kiểm màn hình bằng tài khoản Vận hành Sao Nghệ: thấy kỳ 12/2026 Tạm tính và kỳ 11/2026 Nháp.

## 8. Thứ tự làm

1. (a) Kỳ theo giờ Việt Nam, `draftPending`, chống trùng bên rỗng, kiểm thử tiêu chí 4.
2. (b) Phạm vi xem, quyền, "Phần thông tin", kiểm thử tiêu chí 2 và 6.
3. (c) Kỳ tạm tính, việc làm mới 2 phút, bảng tổng hợp mới, kiểm thử tiêu chí 3.
4. Cột, lọc, xuất Excel, màn hình rỗng, kiểm thử tiêu chí 5.
5. Thông báo khi chốt.

## 9. Quyết định đã duyệt (01/12/2026)

1. Không thêm quyền xem tất cả cho Quản trị. Quản trị không xem bảng kê; chỉ vai trò Đối soát thấy tất cả.
2. Cột số kiện để trống, không dùng công thức tạm, không thêm cột vào `kv_charge`. Làm ở Gói C.
3. Tự bù mọi kỳ trước còn thiếu: chỉ lập kỳ có lượt phí, không đụng kỳ đã chốt.
4. Đợt này chỉ gửi Telegram khi chốt bảng kê, không làm chuông trên trang web.
5. Vận hành đối tác được xem, xác nhận và khiếu nại bảng kê của đối tác mình.
6. Sửa luôn lỗi có thể lập trùng bảng kê khi ô bên để trống (mục 2.1).
7. Ghi chú phát hành: trước khi phát hành phải gán kho trung chuyển cho mọi tài khoản "Đối tác xem" (mục 7).
8. Môi trường: kiểm thử chạy bằng Node 22 (nvm) sau `npm ci`; không chạy kiểm thử bằng Node 24.
9. Làm mới bảng tổng hợp mỗi 2 phút không được chặn người đang đọc (mục 2.3.1).
