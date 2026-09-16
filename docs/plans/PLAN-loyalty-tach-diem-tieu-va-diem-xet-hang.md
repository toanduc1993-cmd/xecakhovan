# Spec — Loyalty: Tách điểm tiêu dùng và điểm xét hạng

## Bối cảnh

Hiện tại một loại điểm (`loyalty.point.type`) vừa là điểm tiêu dùng vừa là điểm xét hạng.
Hai chỉ số được tính từ **cùng một cột** `points` của sổ cái `loyalty_point_transaction`:

| | Điểm tiêu dùng | Điểm xét hạng |
|---|---|---|
| Hàm | `available_balance()` — [loyalty.point.transaction.js:127](../../modules/loyalty/models/loyalty.point.transaction.js#L127) | `ytd_earned()` — [loyalty.point.transaction.js:152](../../modules/loyalty/models/loyalty.point.transaction.js#L152) |
| Công thức | `SUM(remaining)` đã matured, chưa hết hạn (FEFO) | `SUM(points)` trong năm, `reason IN (program_award, manual_adjust, return_deduct)` |
| Ai đọc | `lib/redeem.js`, `lib/order_payment.js` | `recompute_tier()` — [ledger.js:183](../../modules/loyalty/lib/ledger.js#L183) |

Đổi quà / hết hạn / clear inactive **đã không** làm tụt hạng. Cái chưa làm được là: tỷ lệ
tích 2 loại điểm luôn 1:1, không thể có "đơn này cộng 100 điểm tiêu nhưng 200 điểm xét hạng".

**Ràng buộc production**: đã có chương trình đang chạy, >700 khách hàng có số dư điểm.
Mọi thay đổi phải **không làm mất số dư đang có** và **không làm đổi hạng** của khách tại
thời điểm cutover.

## Quyết định thiết kế

Dùng **cơ chế `loyalty.point.type` sẵn có** — tách thành 2 loại điểm riêng, phân biệt bằng
**cột `kind` thêm mới** trên `loyalty_point_type`.

> **Phân loại bằng cột `kind` trên `loyalty_point_type`: `'spend'` | `'rank'`.**

```js
// models/const.js
const POINT_KIND = { SPEND: 'spend', RANK: 'rank' };
const is_rank = (pt) => pt && pt.kind === POINT_KIND.RANK;
// SQL: pt.kind = 'rank'   /   pt.kind <> 'rank'
```

Đây là **cột thêm mới**, không phải suy diễn từ `loyalty_tier.point_type` (có bậc hạng) hay từ
`value_per_point` (để trống), cũng không phải quy ước đặt tên trên `code`:

- **Không có chicken-and-egg lúc cutover.** Loại điểm mang `kind = 'rank'` ngay khi tạo, trước
  khi có bậc hạng nào trỏ tới. Quy tắc "có bậc hạng ⇒ là loại xét hạng" thì loại điểm mới chưa
  mang tính chất đó cho tới pha 5 của script cutover.
- **Không overload `value_per_point`.** Nó là dữ liệu quy đổi tiền, không phải cờ phân loại;
  quà đổi dùng `point_cost` riêng nên "vpp trống" không chắc đồng nghĩa "không tiêu được".
- **Không dựa vào quy ước đặt tên.** Một quy ước hậu tố (`code` kết thúc bằng `_xh`) phải nuôi
  thêm 2 luật phòng thủ chỉ để tự bảo vệ: cấm đổi `code` làm mất hậu tố, và ép/kiểm hoa-thường.
  `kind` là cờ ngữ nghĩa, không phải field định danh người dùng sửa thường xuyên → chỉ còn
  **một** luật thật: cấm đổi `kind` khi đã có giao dịch.
- **UI tự mô tả.** Người vận hành chọn dropdown *Tiêu dùng / Xét hạng*, không phải nhớ đặt mã
  đúng hậu tố. Quy ước ngầm luôn là thứ sẽ bị phá.
- **Tương thích ngược 100%.** `DEFAULT 'spend'` phủ đúng toàn bộ dữ liệu hiện có — mọi loại điểm
  đang chạy đều là điểm tiêu dùng → **không phải backfill**, hành vi không đổi cho tới khi tạo
  loại `rank` đầu tiên.

**Chỉ 2 giá trị.** Không thêm `'both'` để mô tả trạng thái hiện tại của loại điểm cũ — nó đẻ
nhánh điều kiện ở mọi chỗ mà không giải quyết gì: sau cutover loại cũ thuần là `spend`.

**Vai trò của loại điểm hiện hữu: giữ nguyên làm điểm tiêu dùng** (`kind = 'spend'` theo default).
Không đụng vào số dư đang có của >700 KH. Loại điểm xét hạng là loại **mới**, được backfill lịch sử.

### Không làm (out of scope)
- Không thêm cột trên `loyalty_point_transaction`, không đổi công thức `available_balance` /
  `ytd_earned`.
- Không đổi kỳ xét hạng (vẫn YTD theo năm dương lịch).
- Không thêm integration pattern, không đổi data zone.

---

## Thay đổi code

### 1. `recompute_tier` — không tạo dòng hạng rác
[lib/ledger.js:183-247](../../modules/loyalty/lib/ledger.js#L183)

Hiện tại: award vào loại điểm nào cũng upsert `loyalty_member_tier` cho loại điểm đó; nếu
loại đó không có bậc hạng thì ghi `tier = NULL`. Sau khi tách, mỗi member sẽ có 1 dòng rác
cho loại điểm tiêu dùng.

Sửa: chỉ duy trì `loyalty_member_tier` cho loại `rank`.

**Đổi chữ ký để truyền bản ghi loại điểm xuống**, không `findById` bên trong:

```js
// trước: recompute_tier(db, member, point_type_id, isGlobal, customer_id)
async function recompute_tier(db, member, pt, isGlobal, customer_id) {
    if (!is_rank(pt)) return;          // ← một dòng, không query thêm
    const point_type_id = pt.id;
    ...
```

Cả 2 caller **đã có sẵn `pt`** nên không phát sinh query nào:
[ledger.js:25](../../modules/loyalty/lib/ledger.js#L25) trong `award_points`, và
[scheduler.js:210](../../modules/loyalty/scheduler.js#L210) trong `recompute_all_tiers`.
Riêng caller thứ hai là vòng lặp per (member × point_type) — thêm 1 `findById`/vòng là lãng phí thật.

> Dòng `member_tier` cũ trên loại điểm không phải `rank` sẽ **đóng băng** vì hàm return sớm. Không
> thành vấn đề: pha 5 của script cutover `UPDATE` chính các dòng đó sang loại `rank` (mục 11),
> không để lại dòng ma nào.

### 2. `tier_max_points` — tra hạng sai loại điểm  ⚠️ BUG
[providers/spend/tier_max_points.js:29](../../modules/loyalty/providers/spend/tier_max_points.js#L29)

```js
const mt = await MemberTier.first([['member','=',memberId], ['point_type','=',ctx.point_type]]);
```
`ctx.point_type` khi tiêu điểm = loại điểm **tiêu dùng**, nhưng hạng nằm ở loại điểm **xét hạng**
→ luôn trả `fallback`, chính sách "trần điểm/lần theo hạng" mất tác dụng.

**Không** sửa thành "tra hạng ở loại điểm `rank`" — sai khi khách có hạng ở **nhiều** loại điểm
xét hạng (VD Vàng ở `diemA_xh`, Bạc ở `diemB_xh`): không xác định được lấy hạng nào.

Sửa đúng: **so khớp theo tier ID**, không tra theo `point_type` nữa.

```js
// config by_tier[].tier đã tự định danh loại điểm: mỗi loyalty_tier thuộc đúng 1 point_type,
// và loyalty_tier.id là SERIAL PK duy nhất toàn hệ thống.
const mts = await MemberTier._search([['member', '=', memberId]]);
const current = new Set(mts.filter(m => m.tier).map(m => m.tier));
const caps = byTier.filter(e => current.has(tierId(e)))
                   .map(e => parseFloat(e.max_points))
                   .filter(c => Number.isFinite(c) && c >= 0);   // lọc TRƯỚC khi check length
return caps.length ? Math.min(...caps) : fallback;               // caps rỗng → fallback, không Infinity
```

- Không cần thêm cấu hình mapping "loại điểm tiêu → loại điểm xét hạng".
- Khách khớp **nhiều** dòng cấu hình (có hạng ở nhiều loại điểm `rank`) → lấy **`min`**, nhất
  quán với `_compute_cap` vốn đã lấy min across providers ([spend.js:96](../../modules/loyalty/lib/spend.js#L96)).
- Không khớp dòng nào → `default_max_points` như cũ.

[conditions/member_tier.js:14](../../modules/loyalty/providers/conditions/member_tier.js#L14)
**không bị ảnh hưởng** — nó đã so khớp theo tier ID (`.some(mt => tiers.includes(mt.tier))`),
đúng cách ngay từ đầu.

### 3. `max_awards_per_member` bị chia đôi  ⚠️ BUG
[lib/ledger.js:258](../../modules/loyalty/lib/ledger.js#L258) — `count_awards_for_program()`
đếm `COUNT(DISTINCT COALESCE(event_ref, id::text))`. Sau khi tách, mỗi chương trình có **2
dòng reward** (1 điểm tiêu + 1 điểm xét hạng) → mỗi đơn sinh 2 `event_ref` khác nhau
(`order:<id>:<reward_id>`) → giới hạn "số lần award/member" chỉ còn một nửa.

**Chốt cách sửa: cắt hậu tố `:<reward_id>` khỏi `event_ref` rồi mới `COUNT(DISTINCT)`.**

```sql
COUNT(DISTINCT COALESCE(regexp_replace(event_ref, ':[0-9]+$', ''), id::text))
```

Không dùng `COALESCE(sale_order::text, ...)`: nó chỉ gộp đúng cho trigger đơn hàng. Trigger
sinh nhật / kỷ niệm có `sale_order = NULL` và `event_ref = birthday:<cust>:<date>:<reward_id>`
→ vẫn nhân đôi. Cắt hậu tố là cách đồng nhất cho **mọi** trigger.

### 4. Scheduler bỏ qua loại điểm xét hạng
[scheduler.js:329](../../modules/loyalty/scheduler.js#L329) `clear_inactive_points`,
[scheduler.js:400](../../modules/loyalty/scheduler.js#L400) `expire_points`

Hai job này sẽ sinh giao dịch `expiry_deduct` / `inactivity_clear` cho loại điểm xét hạng.
Không sai (2 reason này bị loại khỏi `ytd_earned` nên **không ảnh hưởng hạng**) nhưng rác sổ cái.

Sửa: thêm `AND pt.kind <> 'rank'` vào 2 câu SQL quét (cả hai đã join hoặc dễ join
`loyalty_point_type`).

> **Sau mục 13 thì đây là hàng rào, không phải cơ chế chính.** `remaining = NULL` trên loại `rank`
> đã khiến cả 2 job không thể chạm tới nó. Riêng filter của `expire_points` là **thừa hoàn toàn**
> (`expires_at` luôn `NULL`). Giữ cả hai như lớp phòng vệ thứ hai thì được — nhưng phải ghi rõ là
> hàng rào, để sau này không ai tưởng nó là thứ duy nhất đang giữ. Điểm xét hạng **không hết hạn, không bị clear inactivity**
— chỉ reset theo kỳ YTD.

### 5. View `loyalty.member.points` + UI thành viên
[models/loyalty.member.points.js](../../modules/loyalty/models/loyalty.member.points.js),
[views/members/list.pug](../../modules/loyalty/views/members/list.pug),
[views/members/detail.pug](../../modules/loyalty/views/members/detail.pug)

View trả 1 dòng / (member × point_type) → sau khi tách mỗi khách có **2 dòng**:
- dòng điểm tiêu dùng: `available` có nghĩa, `tier_name` rỗng;
- dòng loại `rank`: `available` **tự bằng 0** nhờ `remaining = NULL` (mục 13), `tier_name` có badge hạng.

Sửa UI: dòng loại `rank` hiển thị cột **"Điểm xét hạng (trong năm)"** = `ytd_earned` (view đã có sẵn
cột này) thay cho "Khả dụng"; dòng điểm tiêu dùng hiển thị "Khả dụng" như cũ. Badge hạng giữ ở dòng `rank`.

> Nhẹ hơn bản trước nhờ mục 13: không còn phải lo cột "Khả dụng" trả một con số vô nghĩa cần đổi
> nhãn — nó trả 0 vì bản chất, chỉ cần ẩn/thay cột cho gọn.

### 6. Màn cấu hình chương trình
[views/programs/form.pug](../../modules/loyalty/views/programs/form.pug)

Người dùng phải nhập **2 dòng reward** cùng công thức, khác loại điểm. Engine đã hỗ trợ sẵn
(mỗi `loyalty_program_reward` có `point_type` riêng — [engine.js:92](../../modules/loyalty/lib/engine.js#L92)),
**không cần sửa engine**. Chỉ thêm nút *"Nhân bản sang loại điểm khác"* trên dòng reward cho đỡ nhập tay.

### 7. Màn loại điểm
[views/point_types/list.pug](../../modules/loyalty/views/point_types/list.pug)

- Thêm dropdown **Loại điểm**: *Tiêu dùng* (`spend`, mặc định) / *Xét hạng* (`rank`), kèm chú
  thích "Điểm xét hạng không tiêu được — chỉ dùng để xếp hạng thành viên".
- Badge "Xét hạng" trên dòng có `kind = 'rank'` để nhìn danh sách là biết.
- Ẩn/khoá ô *Giá trị quy đổi (VNĐ/điểm)* khi chọn *Xét hạng*.
- Dropdown **khoá lại** (readonly) khi loại điểm đã phát sinh giao dịch — xem luật ở mục 8.

### 8. Enforce quy ước ở write-time  ← phần làm cho quy ước có hiệu lực

Quy ước đặt tên chỉ đáng tin khi có validate. Thêm vào `write()` của các model:

| Model | Luật | Lý do |
|---|---|---|
| [loyalty.point.type](../../modules/loyalty/models/loyalty.point.type.js) | `kind = 'rank'` ⇒ `value_per_point` phải rỗng | chặn cấu hình mâu thuẫn |
| [loyalty.point.type](../../modules/loyalty/models/loyalty.point.type.js) | **cấm đổi `kind`** khi loại điểm đã có giao dịch | đổi `kind` = đổi ngữ nghĩa toàn bộ sổ cái đã ghi |
| [loyalty.tier](../../modules/loyalty/models/loyalty.tier.js) | bậc hạng chỉ gắn được vào loại `rank` | cấu hình xét hạng phải trỏ đúng loại |
| [loyalty.reward.item](../../modules/loyalty/models/loyalty.reward.item.js) | cấm `point_type` là loại `rank` | không đổi quà bằng điểm xét hạng |
| [lib/order_payment.js](../../modules/loyalty/lib/order_payment.js) | `customer_balances()` bỏ qua, `apply()` throw rõ ràng với loại `rank` | thông báo lỗi đúng nguyên nhân thay vì "chưa cấu hình VNĐ/điểm" |
| `loyalty_program_reward` | **KHÔNG chặn** | đây là chỗ duy nhất được award vào loại `rank` |

**Cả 2 luật point-type đều phải `findById` trước.** `Model._write` nhánh update chỉ ghi những cột
có trong `args` ([base.js:815-830](../../node_modules/template-core/db/models/base.js#L815)), mà UI
thường gửi một phần (`{id, name}`) — không có `kind`, không có `value_per_point`. Không đọc bản ghi
hiện tại rồi merge trước khi validate thì **luật im lặng không chạy**. Rủi ro thấp hơn bản `rank`
(`kind` hiếm khi nằm trong `args`, và default `'spend'` là phía an toàn) nhưng vẫn phải làm.

> Luật hoa/thường của `code` trong bản trước **bỏ hẳn** — `kind` là enum, không phải chuỗi tự do.

**Grandfathering**: production đang có bậc hạng gắn trên loại điểm **không** phải `rank`. Luật ở
`loyalty.tier` chỉ chặn khi **tạo mới** (`!args.id`), để ladder cũ còn sửa được cho tới khi
pha 5 của script cutover `UPDATE` chúng sang loại `rank`. Pha 5 chạy SQL thô nên không vướng
luật này. Sau cutover có thể siết thành chặn cả update.

### 9. Điều chỉnh điểm thủ công — mặc định loại điểm tiêu dùng
[loyalty.point.adjustment.js](../../modules/loyalty/models/loyalty.point.adjustment.js),
[views/members/_adjust_modal.pug](../../modules/loyalty/views/members/_adjust_modal.pug),
[loyalty-adjust.js](../../public/themes/metronic/app/loyalty-adjust.js)

Model đã nhận `point_type` làm tham số nên **không cần đổi logic**; chỉ sửa UI: ô chọn loại điểm
mặc định chọn loại **không** phải `rank`, người vận hành vẫn đổi sang loại `rank` được khi cần cộng/trừ
điểm xét hạng riêng. Import Excel giữ nguyên cột `point_type_code` (đã bắt buộc chỉ định).

**Ẩn ô "Ngày hết hạn" khi chọn loại `rank`.** `adjust()` nhận `expires_at`
([loyalty.point.adjustment.js:105](../../modules/loyalty/models/loyalty.point.adjustment.js#L105)),
nhưng mục 13 ép `expires_at = NULL` cho loại `rank` → giá trị người vận hành nhập bị **nuốt im lặng**.
Ẩn ô (và bỏ qua cột tương ứng khi import dòng loại `rank`, kèm cảnh báo) thay vì để họ nhập vào hư không.

### 10. App Member (btnet) — `history()` nhân đôi trước mắt khách  ⚠️ BUG
[modules/btnet/models/bt.member.loyalty.js](../../modules/btnet/models/bt.member.loyalty.js)

Facade ví điểm cho App Member. Cả 3 endpoint đều không phân biệt loại điểm:

| Hàm | Vấn đề | Sửa |
|---|---|---|
| `tier()` [:74](../../modules/btnet/models/bt.member.loyalty.js#L74) | *Không phải bug ngay*: sau mục 1 + pha 5 thì không còn dòng `member_tier` nào trên loại tiêu dùng, nên `rows[0]` không thể trả hạng ma. Rủi ro thật chỉ khi có **≥2 loại `rank`** — `ORDER BY pt.id` chọn tuỳ tiện | lọc `kind = 'rank'` cho tường minh (làm gọn, không gấp) |
| `history()` [:64](../../modules/btnet/models/bt.member.loyalty.js#L64) | không lọc `point_type` → **mỗi đơn hiện 2 dòng**, khách thấy điểm nhân đôi trong lịch sử ví | lọc `point_type` = loại ví |
| `_default_point_type()` [:26](../../modules/btnet/models/bt.member.loyalty.js#L26) | fallback `ORDER BY id ASC` có thể vớ phải loại `rank` khi setting trống | loại trừ `kind = 'rank'`; validate setting `bt.member.point_type` không trỏ vào loại `rank` |

`tiers_for_member()` [loyalty.member.tier.js:48](../../modules/loyalty/models/loyalty.member.tier.js#L48) chỉ btnet dùng
→ sửa thẳng trong hàm (thêm điều kiện `kind = 'rank'`) là xong cả `tier()`.

**`history()` là bug thật và thấy được ngay**: mỗi đơn hiện 2 dòng trong lịch sử ví App Member,
khách đọc ra như điểm bị nhân đôi. Ưu tiên cao nhất trong mục này.

### 11. Cấu hình lưu **tier ID** ở 3 nơi — quyết định chiến lược chuyển ladder  ⚠️ NGHIÊM TRỌNG

Ba bảng config lưu **ID của `loyalty_tier`** trong JSONB:

| Bảng | Đường dẫn | Provider |
|---|---|---|
| `loyalty_program_condition` | `config.tiers[]` | `member_tier` |
| `loyalty_spend_policy_condition` | `config.tiers[]` | `member_tier` |
| `loyalty_spend_policy_limit` | `config.by_tier[].tier` | `tier_max_points` |

Nếu cutover **nhân bản** ladder sang loại `rank` (tier ID mới) rồi soft-delete ladder gốc, cả 3
chỗ này trỏ vào bậc hạng **không còn ai giữ** → điều kiện im lặng false, cap im lặng rơi về
`default_max_points`. Không lỗi, không log. Hỏng nặng hơn bug `tier_max_points` ban đầu.

**→ Đổi chiến lược: CHUYỂN ladder tại chỗ, không nhân bản.**

```sql
UPDATE loyalty_tier SET point_type = <xh> WHERE point_type = <src> AND deleted_at IS NULL;
```

Tier ID **giữ nguyên** → cả 3 config còn nguyên giá trị, **không cần remap JSONB**, không cần
đối soát. Kéo theo 3 hệ quả tốt:

- **Migration unique constraint không còn cần** (quyết định 1) — ladder được *chuyển*, không
  *nhân đôi*, nên không có mã trùng trên 2 loại điểm. Bỏ được cả migration lẫn rủi ro của nó.
- `loyalty_member_tier` và `loyalty_member_tier_history` cũng `UPDATE point_type` theo →
  **hạng và lịch sử hạng liền mạch**, không đứt đoạn tại mốc cutover.
- Pha "dọn `member_tier` cũ" biến mất — không còn dòng ma nào để dọn.

### 12. Backfill không được sinh lịch sử hạng giả

Pha backfill đi qua `ledger.award_points` → mỗi dòng gọi `recompute_tier` → ghi
`loyalty_member_tier_history` với `changed_at = new Date()`. Với >700 KH, cutover sẽ đẻ ra
**hàng trăm sự kiện "thăng hạng" giả** đề ngày chạy script, làm hỏng biểu đồ
[tier.history.monthly](../../modules/loyalty/models/loyalty.tier.history.monthly.js).

Sửa: thêm tuỳ chọn `skip_recompute` cho `award_points`, backfill bật cờ này; recompute **một lần**
ở pha cuối. Vì lúc đó `ytd_earned(rank)` đã bằng `ytd_earned(gốc)` nên hạng **không đổi** →
`recompute_tier` không ghi dòng history nào (nó chỉ ghi khi `tier` khác trước).

Lợi ích kèm theo: không có giai đoạn hạng "nhấp nháy" (tụt về thấp nhất rồi leo dần) trong lúc
backfill chạy.

### 13. Điểm xét hạng phải BỎ maturity/expiry và bỏ nhánh FEFO  ⚠️ NGHIÊM TRỌNG

`maturity_days` / `expires_days` là cấu hình **cấp chương trình** (`program.trigger_config` —
[worker.js:58](../../modules/loyalty/worker.js#L58)), **không phải cấp reward**. Nên dòng reward
`rank` nhân bản trong cùng chương trình **thừa kế y hệt `expires_at`**.

Ghép với mục 4 (loại `rank` khỏi `expire_points`) thành một chuỗi hỏng im lặng:

1. Dòng điểm xét hạng có `expires_at <= NOW()` nhưng `remaining > 0` (job expiry không chạm tới).
2. `available_balance` loại nó ra (`expires_at > NOW()` là điều kiện bắt buộc).
3. Hoàn đơn → `award_points` với `points < 0` → check available
   [ledger.js:50-63](../../modules/loyalty/lib/ledger.js#L50) fail → `throw`.
4. `worker.js` **nuốt lỗi** ([:389](../../modules/loyalty/worker.js#L389) — `log.warn` rồi `continue`).
5. Khách **giữ nguyên điểm xét hạng của đơn đã trả**. Không lỗi, không alert, một dòng log.

Đây đúng là kịch bản mà quyết định 6 ("hoàn đơn trừ cả 2 loại — không cần sửa") tưởng là an toàn.

**Sửa** — với loại `rank`, trong `award_points` (cả award live lẫn dòng mirror của script):

1. ép `matures_at = expires_at = NULL`;
2. ép **`remaining = NULL`** (thay vì `= points`);
3. **bỏ hẳn nhánh check-available + FEFO** khi `points < 0`;
4. **bỏ guard `balance_after < 0`** — cho phép số dư âm trên loại `rank`.

Sổ cái xét hạng là `SUM(points)` thuần; `remaining` / FEFO / maturity / expiry **không có ý nghĩa** ở đó.

**Vì sao phải bỏ cả guard `balance_after < 0`** (điểm 4): guard ở
[ledger.js:44-47](../../modules/loyalty/lib/ledger.js#L44) nằm **trước** nhánh `isDeduct`, áp cho
mọi loại điểm, **độc lập** với check-available mà điểm 3 gỡ. Chuỗi hỏng vẫn còn nguyên qua đường khác:
`ratio` được tính riêng cho **từng phiếu trả**, mỗi lần lấy `returnOrder.amount / order.total_cost`
([worker.js:336](../../modules/loyalty/worker.js#L336)) → 2 phiếu trả từng phần 60% + 60% trên cùng
một đơn → trừ tổng **120%** của dòng award → `balance_after < 0` → `throw` → worker nuốt lỗi
([:389](../../modules/loyalty/worker.js#L389)). Đúng lại kịch bản mục 13 đang đi sửa.

Cho âm là an toàn: `ytd_earned` đã bọc `MAX(0, …)`, và `balance_after` trên loại `rank` vốn không
phải số dư tiêu được — không màn hình nào dùng nó làm "điểm còn lại".

**`remaining = NULL` (điểm 2) là bất biến tầng ghi, thay cho các filter phải-nhớ.** Mọi câu quét
`remaining > 0` tự động bỏ qua loại `rank`, không cần ai nhớ thêm điều kiện:

| Nơi quét | Hệ quả |
|---|---|
| `clear_inactive_points` ([scheduler.js:349](../../modules/loyalty/scheduler.js#L349)) | `available` = 0 → `WHERE b.available > 0` loại ra |
| `expire_points` | `expires_at IS NOT NULL AND remaining > 0` → không bao giờ khớp |
| `available_balance()` / `pending_points()` | `SUM(NULL)` → 0 |
| cột `available` của `vw_loyalty_member_points` | `CASE WHEN remaining > 0` không khớp → 0 |

> Sau mục 13 thì quyết định 6 mới thực sự đúng: `return_deduct` chọn giao dịch gốc bằng
> `sale_order + reason=program_award + points>0` ([worker.js:319](../../modules/loyalty/worker.js#L319)),
> không lọc `point_type`, nên tự động trừ cả 2 loại. Không cần sửa **worker**, nhưng **phải** sửa ledger.

### 14. Dashboard loyalty — 7 widget sẽ mọc thêm series / gấp đôi số
[modules/btnet-dashboards/seed.js:242-350](../../modules/btnet-dashboards/seed.js#L242)

7 widget seed trên `loyalty.kpi`, `loyalty.point.monthly`, `loyalty.tier.snapshot`. Cả 3 view đều
`GROUP BY point_type` nên **dòng không bị gộp nhầm**, nhưng mọi chart mọc thêm 1 series và các số
tổng (`total_earned`, `points_earned`, `total_outstanding`) **gấp đôi** nếu tổng không tách theo loại điểm.

> **Prerequisite — không có nó thì cả mục 14 treo.** `rp_basic.domains` chỉ chạy trên cột của model,
> mà **cả 3 view đều không expose `kind`**
> ([kpi:14](../../modules/loyalty/models/loyalty.kpi.js#L14),
> [monthly:15](../../modules/loyalty/models/loyalty.point.monthly.js#L15),
> [snapshot:14](../../modules/loyalty/models/loyalty.tier.snapshot.js#L14))
> → domain `kind <> 'rank'` **không viết được**.
>
> Phải thêm `pt.kind AS point_kind` vào `SELECT` **và** `GROUP BY`, cộng khai báo field trong model.
> Ba view này đã `JOIN loyalty_point_type` sẵn
> ([kpi:47](../../modules/loyalty/models/loyalty.kpi.js#L47),
> [monthly:53](../../modules/loyalty/models/loyalty.point.monthly.js#L53),
> [snapshot:58](../../modules/loyalty/models/loyalty.tier.snapshot.js#L58)) → 2 dòng/view.

**Còn view thứ 4: `loyalty.point.balance.monthly`.** Không nằm trên dashboard seed nhưng **là model
đã đăng ký** ([index.js:31](../../modules/loyalty/index.js#L31)) nên có mặt trong report builder, và
`balance` của nó là `SUM(t.points)`
([:52](../../modules/loyalty/models/loyalty.point.balance.monthly.js#L52)) → **gấp đôi sau khi tách**.
Chính plan đã gọi tên nó ở §`created_at` là thứ sẽ hỏng nếu không nắn ngày.

⚠️ Khác 3 view kia: nó **không** `JOIN loyalty_point_type` (chỉ join tx + nhóm KH) → thêm
`point_kind` ở đây tốn thêm **một JOIN**, không phải "2 dòng".

| Widget | Xử lý |
|---|---|
| KPI `total_earned` / `total_outstanding` / `points_earned` | thêm domain **loại trừ** `kind = 'rank'` — đây là số điểm tiêu dùng |
| `liability_vnd` | **an toàn**, không cần sửa: `COALESCE(value_per_point, 0)` → loại `rank` đóng góp 0 |
| `tier.snapshot` (phân hạng thành viên) | thêm domain **chỉ lấy** `kind = 'rank'` — hạng chỉ tồn tại ở đó |

Chốt: **domain lọc**, không hiển thị 2 series — 2 series khiến người đọc dashboard cộng nhầm
`total_earned`, mà nhãn nào cũng không cứu được thói quen đọc tổng.

### 15. Hai script one-off cũ phá bất biến mới  ⚠️

Cả hai đều là script chạy tay, **không lọc `point_type`**, và không có gì chặn ai đó chạy lại sau
cutover. Hỏng im lặng: không lỗi, không log.

**a) [scripts/migrate_remaining.js:37-43](../../modules/loyalty/scripts/migrate_remaining.js#L37)**

```sql
-- Bước 2 của script:
UPDATE loyalty_point_transaction SET remaining = points
 WHERE points > 0 AND remaining IS NULL
```

`points > 0 AND remaining IS NULL` là **đúng chính xác hình dạng của dòng `rank`** sau mục 13.
Chạy lại script này sau cutover sẽ **tái vũ trang toàn bộ chuỗi mục 13 vừa tháo**:
`available_balance` của loại `rank` khác 0 → `clear_inactive_points` bắt đầu clear điểm xét hạng
→ cột "Khả dụng" hiện lại số vô nghĩa.

Sửa: thêm `AND pt.kind <> 'rank'` (join `loyalty_point_type`) vào **bước 1 và bước 2**, hoặc guard
cứng ngay đầu file. Bước 3 (`SET remaining = NULL WHERE points < 0`) vô hại.

**b) [scripts/backfill_tier_history.js](../../modules/loyalty/scripts/backfill_tier_history.js)** —
**đã an toàn sẵn, KHÔNG cần guard.**

Kiểm lại khi code: script bỏ qua mọi cặp (member, point_type) đã có history "thật"
(`reason <> 'reconstructed'` — [:70](../../modules/loyalty/scripts/backfill_tier_history.js#L70))
và chỉ `DELETE` các dòng `reason = 'reconstructed'` do chính nó ghi
([:84](../../modules/loyalty/scripts/backfill_tier_history.js#L84)). Lịch sử hạng chuyển sang loại
`rank` ở pha 5 mang `reason = 'point_change'` → luôn bị skip.

> Cảnh báo "sẽ xoá sạch lịch sử các năm cũ" ở bản plan trước **sai** — không cần chặn khoảng
> thời gian, không cần sửa script.
>
> Còn đúng một ca hẹp: member mà history **chỉ gồm** dòng `reconstructed` (đã từng được tái dựng
> trước đây) sẽ không được skip, và lần chạy lại sẽ tái dựng từ ledger loại `rank` — vốn chỉ có
> dữ liệu năm nay. Ghi comment cảnh báo ở đầu file là đủ; không đáng chặn cứng.

> Cả hai cần thêm comment ở đầu file nói rõ script chỉ dành cho giai đoạn **trước** cutover —
> guard trong SQL bảo vệ dữ liệu, comment bảo vệ người chạy.

---

## Thay đổi schema

### Migration duy nhất — cột `kind`

`migrations/<ts>_loyalty-point-type-kind.js`:
```sql
ALTER TABLE loyalty_point_type
  ADD COLUMN IF NOT EXISTS kind VARCHAR(10) NOT NULL DEFAULT 'spend';
```

⚠️ **Kiểu phải khớp chính xác với khai báo trong model, nếu không mỗi lần deploy sẽ `ALTER` lại.**
`sync()` so `character_maximum_length` của DB với `field.datatype` và phát
`ALTER TABLE … ALTER COLUMN kind TYPE …` khi lệch
([base.js:284-286](../../node_modules/template-core/db/models/base.js#L284)).
`DATATYPES.SHORT_STRING` là `VARCHAR(50)` ([base.js:14](../../node_modules/template-core/db/models/base.js#L14))
→ khai `SHORT_STRING` mà migration ghi `VARCHAR(10)` thì mỗi deploy nới lại về 50, migration thành vô nghĩa.

**Chốt: model khai literal `datatype: 'VARCHAR(10)'`**, khớp migration. Có tiền lệ trong chính
module — `conditions_logic` dùng `datatype: "VARCHAR(3)"`
([loyalty.program.js:24](../../modules/loyalty/models/loyalty.program.js#L24)).

- Postgres 11+ làm `ADD COLUMN ... DEFAULT` bằng **metadata, không rewrite bảng**; `loyalty_point_type`
  lại chỉ vài dòng → gần như không rủi ro trên hệ đang chạy.
- `DEFAULT 'spend'` phủ đúng toàn bộ dữ liệu hiện có (mọi loại điểm đang chạy đều là điểm tiêu dùng)
  → **không phải backfill**, không vi phạm luật "migration không vá dữ liệu".
- Khai báo field tương ứng trong [loyalty.point.type.js](../../modules/loyalty/models/loyalty.point.type.js)
  cho DB mới: `{ datatype: 'VARCHAR(10)', required: true, default: "'spend'", label: 'Loại điểm' }`.
  Nháy đơn lồng trong `default` là đúng — nhánh `ADD COLUMN` nhét `field.default` raw vào `DEFAULT`
  ([base.js:299-302](../../node_modules/template-core/db/models/base.js#L299)).
- Validate giá trị ở `write()` (chỉ `spend` | `rank`) — theo `common/database.md`, business rule ở
  application layer, **không** dùng CHECK constraint.

### Index mới — không qua migration

Partial unique index chống mirror trùng (`idx_loyalty_ptx_rankmirror`, xem mục Idempotency) đặt
trong `_post_schema()` của
[loyalty.point.transaction.js](../../modules/loyalty/models/loyalty.point.transaction.js) —
đúng khuôn 10 index sẵn có ở đó, chạy theo `sync()` khi deploy.

### Không cần nới `UNIQUE(owner, code)` của `loyalty_tier`

Bản trước cần nới vì cutover định **nhân bản** ladder → 2 bậc hạng cùng mã, cùng chủ hàng.
Mục 11 đổi sang **chuyển ladder tại chỗ** (`UPDATE point_type`) nên ladder không bị nhân đôi
→ không có mã trùng → ràng buộc hiện tại vẫn đúng. **Quyết định 1 vẫn không áp dụng.**

---

## Script cutover (KHÔNG phải migration)

Theo `common/database.md`: migration không được dùng để vá/backfill dữ liệu. Script đặt ở
`modules/loyalty/scripts/split_rank_point_type.js` (tiền lệ: `migrate_remaining.js`,
`backfill_order_awards.js`, `backfill_tier_history.js`).

> Đổi tên từ `backfill_rank_points.js` — script làm cả tạo loại điểm, nhân bản cấu hình và
> chuyển ladder, không chỉ backfill.

**Giao diện**: nhận **mã loại điểm gốc**, tự lo phần còn lại.

```bash
node scripts/split_rank_point_type.js --point-type=btnet --dry-run   # mặc định, chỉ đọc
node scripts/split_rank_point_type.js --point-type=btnet --apply     # ghi thật
```

`--dry-run` là **mặc định**; không có `--apply` thì script không ghi gì. Bắt buộc vì pha 5 sửa
dữ liệu đang chạy (`UPDATE point_type` trên 3 bảng hạng).

**Mục tiêu**: hạng của >700 KH sau cutover **giống hệt** trước cutover.
→ `ytd_earned(btnet_xh)` phải bằng `ytd_earned(btnet)` tại thời điểm cutover.

### 8 pha, mỗi pha check-before-write để chạy lại được

| # | Pha | Việc |
|---|---|---|
| 0 | **Snapshot** | Lưu `member → tier` hiện tại ra file JSON — vật chứng để đối chiếu và rollback |
| 1 | **Validate** | `btnet` tồn tại và có `kind = 'spend'`; chưa có loại `rank` nào sinh ra từ nó (có rồi → chế độ resume) |
| 2 | **Tạo loại điểm** | code `btnet_xh` (chỉ là quy ước đọc cho dễ, không mang ngữ nghĩa), **`kind = 'rank'`**, tên `"<tên gốc> (xét hạng)"`, `value_per_point = NULL`, `owner` = owner của loại gốc |
| 3 | **Nhân bản reward** | Mọi `loyalty_program_reward` trỏ `btnet` thuộc program **active & chưa hết hạn** → bản sao `point_type = btnet_xh`, `config` y hệt (tỉ lệ 1:1 theo quyết định 3). **`T` = thời điểm pha này chạy xong** |
| 4 | **Backfill** | Mirror giao dịch `btnet` → `btnet_xh`, bật `skip_recompute` (mục 12) |
| 4b | **Bù trả hàng** | Quét `sale.order.return` accepted trong `[T, now]`, bù `return_deduct` thiếu trên `btnet_xh` |
| 5 | **Chuyển ladder** | **Một transaction**: `UPDATE point_type = btnet_xh` trên `loyalty_tier`, `loyalty_member_tier`, `loyalty_member_tier_history` — tất cả dòng đang trỏ `btnet` |
| 6 | **Recompute** | `recompute_all_tiers()` một lần, rồi in bảng đối chiếu với snapshot pha 0 |

Pha 3 **trước** pha 4–5 giữ đúng nguyên tắc cutover: bật tích trước, backfill sau, chuyển ladder cuối.
Vì cả 3 chạy trong cùng một lần, cửa sổ hở rút từ "vài phút thao tác tay" xuống còn thời gian chạy script.

**Pha 5 là `UPDATE` tại chỗ, không `INSERT` bản sao** — xem mục 11: giữ nguyên tier ID là điều
kiện để cấu hình chương trình và chính sách tiêu điểm không hỏng. Ba bảng phải chuyển cùng nhau
trong một transaction, nếu không hạng sẽ trỏ vào ladder ở loại điểm khác.

**Multi-tenant**: nếu `btnet` là loại điểm **global** (`owner IS NULL`), `UPDATE` ở pha 5 tự động
gom ladder của **mọi chủ hàng** đang có bậc hạng trên nó (`loyalty_tier` khoá theo `(owner, point_type)`)
— không cần lặp theo owner, nhưng phải kiểm số dòng ảnh hưởng khớp với pha 0.

**Phạm vi** (đã chốt: **chỉ năm hiện tại**): sao chép các giao dịch của loại điểm cũ có
`reason IN ('program_award','manual_adjust','return_deduct')` và
`created_at >= DATE_TRUNC('year', NOW())` — đúng bằng tập mà `ytd_earned` đọc.
**Chốt về lịch sử hạng** (sửa mâu thuẫn với pha 5): pha 5 `UPDATE point_type` **toàn bộ**
`loyalty_member_tier_history` sang loại `rank`, kể cả dòng các năm trước. Nghĩa là:

- Màn "Lịch sử hạng" của thành viên **liền mạch**, không đứt tại mốc cutover — đây là lý do chọn
  chuyển hết thay vì chỉ chuyển từ đầu năm nay.
- **Đánh đổi**: sau cutover, loại `rank` có dòng history các năm trước nhưng **không có ledger đỡ**
  (backfill chỉ mirror năm nay), còn loại điểm cũ có ledger nhưng không còn ladder.
  → [lib/tier_reconstruct.js](../../modules/loyalty/lib/tier_reconstruct.js) dựng lại theo từng
  `point_type` từ ledger + ladder nên **chỉ còn đối soát được từ đầu năm hiện tại trở đi**.
  Lịch sử hạng các năm trước thành **dữ liệu tĩnh, không tái dựng/đối soát được**.
- ⚠️ Hệ quả vận hành: **không được chạy** `scripts/backfill_tier_history.js` trên loại `rank` cho khoảng
  trước năm nay — nó `DELETE` rồi `INSERT` lại theo kết quả reconstruct
  ([backfill_tier_history.js:84](../../modules/loyalty/scripts/backfill_tier_history.js#L84)),
  sẽ **xoá sạch** lịch sử các năm cũ vừa chuyển sang. Script cần chặn cứng khoảng thời gian này.

> Chuyển chỉ-năm-nay cũng không cứu được reconstruct: ladder đằng nào cũng rời khỏi loại điểm cũ,
> nên các năm trước mất khả năng tái dựng ở **cả hai** loại. Chuyển hết ít nhất giữ được UX liền mạch.
Không sao chép `redeem` / `expiry_deduct` / `inactivity_clear` / `order_payment` (không ảnh hưởng hạng).

**Cách chạy pha 4 (backfill)**:
- Đi qua `ledger.award_points` (giữ nguyên bất biến: `balance_after` khoá dòng, FEFO,
  recompute tier) — **không** INSERT thẳng.
- **`created_at` KHÔNG truyền qua `award_points` được.** `Model._write` ghi đè
  `args.created_at = new Date()` ở cả hai nhánh insert
  ([base.js:707](../../node_modules/template-core/db/models/base.js#L707),
  [:846](../../node_modules/template-core/db/models/base.js#L846)) và `_upsert` còn
  `delete args.created_at` trước đó ([:689](../../node_modules/template-core/db/models/base.js#L689)).
  `base_date` trong [worker.js:109](../../modules/loyalty/worker.js#L109) **không phải tiền lệ** —
  nó chỉ nắn `matures_at`/`expires_at`, không đụng `created_at`.

- **Giữ ngày gốc là để BÁO CÁO đúng, không phải để HẠNG đúng.** Theo quyết định 2 (phạm vi =
  chỉ năm hiện tại), mọi dòng mirror đều rơi trong `DATE_TRUNC('year', NOW())` dù `created_at`
  là `NOW()` → `ytd_earned` vẫn đúng, hạng vẫn không đổi. Nỗi lo "YTD phồng bằng cả lịch sử"
  chỉ đúng nếu backfill toàn bộ lịch sử — đã loại khỏi phạm vi.

  Cái **thực sự** hỏng nếu không nắn ngày: `loyalty.point.monthly` và `loyalty.point.balance.monthly`
  dồn toàn bộ điểm xét hạng của cả năm vào **tháng chạy script**.

- **Cách nắn**: thêm tuỳ chọn `created_at` cho `award_points`, thực hiện bằng
  `UPDATE ... SET created_at = $1 WHERE id = $2` **bên trong chính transaction** của `award_points`
  (trước `COMMIT`), không phải truyền vào `_write`. Chỉ dùng từ script backfill.
- Chạy **theo thứ tự thời gian tăng dần** để `balance_after` đúng.
- **Idempotent**: `event_ref = 'rankmirror:<tx_id_gốc>'`, check-before-write trước mỗi dòng.
- **Mốc `T` script tự suy ra, không nhập tay**:

  ```sql
  -- T = lúc chương trình bắt đầu award vào loại rank = lúc dòng reward rank được tạo
  SELECT MIN(r.created_at) FROM loyalty_program_reward r
    JOIN loyalty_point_type pt ON pt.id = r.point_type
   WHERE pt.kind = 'rank'
  ```
  `created_at` có trên mọi bảng (template-core tự thêm — [base.js:59](../../node_modules/template-core/db/models/base.js#L59)),
  nên đây **chính là** thời điểm pha 3 chạy, không phải ước lượng.

  Suy ra từ DB thay vì giữ trong biến của tiến trình để **chạy lại vẫn đúng**: lần chạy thứ 2
  đọc lại đúng `T` của lần đầu, không phải `T` mới. `NULL` (chưa có reward `rank` nào — VD chương
  trình đã hết hạn hết) → `T = NOW()`. Giữ `--before=<ISO>` làm cờ override thủ công.

- **Idempotency của mirror KHÔNG có lưới DB đỡ** — phải tự dựng:
  - Unique index hiện có là `(program, event_ref, point_type) WHERE event_ref IS NOT NULL`
    ([loyalty.point.transaction.js:77](../../modules/loyalty/models/loyalty.point.transaction.js#L77)).
    Mirror của `manual_adjust` có `program = NULL`, mà Postgres coi mỗi `NULL` là **distinct**
    → index không chặn được dòng trùng.
  - `ledger.has_awarded()` **return `false` ngay** khi `program` rỗng
    ([ledger.js:247](../../modules/loyalty/lib/ledger.js#L247)) → **script không được dùng hàm này**,
    phải tự query theo `event_ref`.
  - **Thêm partial unique index** trong `_post_schema()` của model transaction (theo đúng khuôn
    `idx_loyalty_ptx_expiry_deduct` đã có):
    ```sql
    CREATE UNIQUE INDEX IF NOT EXISTS idx_loyalty_ptx_rankmirror
        ON loyalty_point_transaction (event_ref) WHERE event_ref LIKE 'rankmirror:%';
    ```

- **Hai lớp chống nhân đôi**, mỗi lớp bắt một ca khác nhau:
  1. `event_ref = 'rankmirror:<tx_id_gốc>'` + unique index ở trên → chống **chạy lại script**.
  2. Mốc `T` → chống **đụng độ với điểm do chương trình award sau cutover**.

  Lớp 1 **không thay được** lớp 2: giao dịch gốc sau `T` có `event_ref = order:<X>:<rw_tiêu>`,
  bản `rank` live có `order:<X>:<rw_xh>` — backfill định ghi `rankmirror:<tx_id>`, chuỗi này chưa
  tồn tại nên check `rankmirror` **không bắt được**, vẫn nhân đôi. Muốn tự phát hiện phải viết
  luật khớp riêng cho từng trigger (order khớp theo `sale_order`, birthday/anniversary khớp theo
  prefix `birthday:<cust>:<date>:`).

  **Và có một ca không luật nào cứu được**: `manual_adjust` sau `T` **không set `event_ref`**
  ([loyalty.point.adjustment.js:97](../../modules/loyalty/models/loyalty.point.adjustment.js#L97))
  và theo quyết định 5 thì mặc định chỉ cộng điểm tiêu dùng — **không có counterpart `rank` nào để
  đối chiếu**. Self-check sẽ kết luận "chưa mirror" → cộng điểm xét hạng mà người vận hành không
  hề muốn. Chỉ mốc thời gian mới phân biệt được.

- Có cờ `--dry-run` in ra bảng đối chiếu `member | ytd_cũ | ytd_mới | hạng_cũ | hạng_mới`,
  kèm dòng đầu in rõ `T` đã suy ra để người chạy xác nhận trước.

---

## Kịch bản cutover production

Nguyên tắc: **bật tích điểm xét hạng TRƯỚC, backfill lịch sử SAU, chuyển ladder CUỐI CÙNG.**
Bật tích trước thì không có khoảng thời gian nào đơn hàng bị mất điểm xét hạng; chuyển ladder
cuối cùng thì hạng khách không đổi cho tới khi mọi dữ liệu đã sẵn sàng.

Toàn bộ phần thao tác dữ liệu **nằm trong script** — người vận hành chỉ chạy 3 lệnh:

1. **Deploy** code (mục 1–14) + migration cột `kind`. Chưa có loại điểm `rank` nào → **hành vi không đổi**.
2. `node scripts/split_rank_point_type.js --point-type=btnet --dry-run`
   → in mốc `T` suy ra được, số reward sẽ nhân bản, số giao dịch sẽ mirror, và bảng đối chiếu
   `member | ytd_cũ | ytd_mới | hạng_cũ | hạng_mới`. **Hạng cũ/mới phải khớp 100%** mới đi tiếp.
3. `node scripts/split_rank_point_type.js --point-type=btnet --apply`
   → chạy 8 pha. In lại bảng đối chiếu với snapshot pha 0.
4. **Theo dõi 1–2 ngày**: số dòng ledger, hạng thay đổi bất thường, log `recompute_all_tiers`.

**Rollback sau `--apply`**: chạy `--rollback` — xem mục Rollback ở cuối. Pha 5 là `UPDATE point_type`
nên đảo ngược được nguyên vẹn; snapshot pha 0 là vật chứng đối chiếu.

### ⚠️ Cửa sổ hở trong lúc script chạy — trả hàng vắt qua `T`

Đơn đặt **trước** `T`, trả hàng chấp nhận **sau** `T` nhưng **trước khi pha 4 mirror tới đơn đó**:
worker tìm giao dịch award của loại `rank` để trừ ([worker.js:319](../../modules/loyalty/worker.js#L319))
→ chưa có → **không trừ điểm xét hạng**. Rồi pha 4 mirror giao dịch award (created_at < `T`) nhưng
bỏ qua `return_deduct` (created_at > `T`) → khách **giữ điểm xét hạng của đơn đã trả**.

Gộp vào một script đã thu cửa sổ này từ "vài phút thao tác tay" xuống còn thời gian chạy pha 3→4,
nhưng **không đóng hẳn được**. Thêm **pha 4b** vào script: sau khi mirror xong, quét
`sale.order.return` có `status = accepted` trong khoảng `[T, now]` và bù các `return_deduct`
còn thiếu trên loại `rank`.

---

## Test (theo `common/testing.md`)

Bổ sung vào `modules/loyalty/test/`:
- `test_ledger.js` — award vào loại điểm **không** phải `rank` không tạo dòng `loyalty_member_tier`;
  award vào loại `rank` thì tạo/cập nhật đúng.
- `test_point_type.js` (mới) — `kind` mặc định `'spend'` khi không truyền; giá trị ngoài
  `spend`/`rank` bị từ chối; `kind = 'rank'` + `value_per_point` bị từ chối; **đổi `kind` khi loại
  điểm đã có giao dịch bị từ chối**; `write({id, name})` (args một phần) vẫn chạy đủ luật
  (regression cho mục 8).
- `test_tier.js` (mới) — tạo bậc hạng trên loại điểm không phải `rank` bị từ chối; **sửa** bậc hạng
  cũ (đã tồn tại) vẫn cho phép (grandfathering).
- `test_ledger.js` — `max_awards_per_member` với chương trình có 2 reward khác loại điểm:
  giới hạn N đơn vẫn là N đơn (regression cho mục 3).
- `test_spend.js` — `tier_max_points` áp đúng cap khi hạng nằm ở loại điểm khác `ctx.point_type`
  (regression cho mục 2); khách có hạng ở **2** loại điểm `rank` cùng được cấu hình → lấy cap **nhỏ hơn**;
  khách không khớp hạng nào → `default_max_points`.
- `test_redeem.js` / `test_order_payment.js` — loại điểm `rank` **không** xuất hiện trong
  `customer_balances()`, `apply()` bị từ chối, và không tạo được `reward.item` trỏ vào nó.
- `test_ledger.js` — `expire_points` / `clear_inactive_points` **không** đụng loại điểm `rank`
  kể cả khi `loyalty.expires_days > 0` (regression cho mục 4).
- `test_tenant_isolation.js` — loại điểm xét hạng của storer A không lộ sang storer B.
- **Script — bất biến hạng**: dựng ledger giả, chạy backfill, assert `ytd_earned` và hạng
  trước/sau **bằng nhau**; chạy backfill 2 lần assert không nhân đôi (idempotency).
- **Script — suy ra `T`**: có dòng reward `rank` → `T` = `created_at` sớm nhất của chúng;
  không có dòng nào → `T = NOW()`.
- **Script — giao dịch sau `T` không bị mirror**: dựng 1 award trước `T` + 1 award sau `T`
  (đã có bản `rank` live) + 1 `manual_adjust` sau `T` (không `event_ref`, không counterpart);
  assert chỉ award trước `T` được mirror. Đây là test khoá lý do `T` không thay được bằng
  check `event_ref`.
- **Script — pha 4b**: đơn trước `T`, trả hàng sau `T`; assert điểm xét hạng
  bị trừ đúng tỉ lệ sau khi chạy cờ này.
- `test_btnet_member_loyalty.js` (mới) — `tier()` trả hạng của loại `rank` chứ không phải loại
  điểm cũ có id nhỏ hơn; `history()` không trả giao dịch của loại `rank`; `_default_point_type()`
  không bao giờ chọn loại `rank` (regression cho mục 10).
- **Script — pha 5 giữ nguyên tier ID**: sau khi chuyển ladder, `loyalty_program_condition.config.tiers`
  và `loyalty_spend_policy_limit.config.by_tier[].tier` vẫn khớp hạng member đang giữ
  (regression cho mục 11 — test này khoá lý do dùng `UPDATE` thay vì nhân bản).
- **Script — không sinh lịch sử hạng giả**: đếm `loyalty_member_tier_history` trước/sau khi chạy
  script; hạng không đổi ⇒ **số dòng không đổi** (regression cho mục 12).
- `test_ledger.js` — **mục 13**: award vào loại `rank` luôn có `matures_at = expires_at = remaining = NULL`
  kể cả khi program có `expires_days > 0`; `award_points` với `points < 0` trên loại `rank` **không**
  chạy check-available/FEFO và **không throw**; **`balance_after` xuống âm được** trên loại `rank`
  (2 phiếu trả 60% + 60% cùng một đơn → tổng trừ 120% vẫn ghi được, không nuốt lỗi).
- `test_ledger.js` — `available_balance()` / `pending_points()` trả 0 cho loại `rank` dù `points > 0`
  (bất biến `remaining = NULL`).
- `test_order_payment.js` / worker return — **regression chuỗi hỏng im lặng**: đơn có điểm `rank`
  đã quá `expires_at` (dựng thủ công) → hoàn đơn **vẫn trừ** điểm xét hạng, không nuốt lỗi.
- **Script — tenant isolation pha 5**: loại điểm gốc là **global** (`owner IS NULL`) với ladder
  của 2 chủ hàng → `UPDATE` chuyển đủ ladder của **cả hai**, và số dòng ảnh hưởng **khớp snapshot
  pha 0 theo từng owner**; không chủ hàng nào mất/thừa bậc hạng.
- **Script — `created_at` giữ ngày gốc**: dòng mirror có `created_at` bằng giao dịch gốc, và
  `loyalty.point.monthly` của loại `rank` phân bổ theo đúng tháng gốc (không dồn vào tháng chạy script).
- **Bất biến `remaining = NULL` sống sót qua script cũ**: chạy `migrate_remaining.js` sau khi đã có
  dòng loại `rank` → `remaining` của chúng **vẫn `NULL`** (regression cho mục 15a).
- ⚠️ **Nâng mock trong test hiện có, nếu không test cũ vỡ**:
  [test_ledger.js:429](../../modules/loyalty/test/test_ledger.js#L429) mock
  `loyalty.point.type.findById` trả `{ id: 1, owner: 1 }` — **không có `kind`** → sau mục 1 thì cả
  `describe('ledger.recompute_tier — tier change')` return sớm và fail. Rà mọi mock point-type trong
  `test_ledger.js` / `test_spend.js`, thêm `kind`.
- `test_tier_reconstruct.js` chạy lại — không đổi logic nhưng phải xanh.

## Rollback

Pha 0–4b chỉ **cộng thêm**, không sửa dữ liệu cũ. Chỉ pha 5 mới sửa dữ liệu đang chạy — và nó
là `UPDATE point_type`, **đảo ngược được nguyên vẹn**. Script cần cờ `--rollback`:

1. `UPDATE point_type = <gốc>` trở lại trên `loyalty_tier`, `loyalty_member_tier`,
   `loyalty_member_tier_history` — cùng một transaction, ngược đúng pha 5.
   Tier ID chưa bao giờ đổi nên mọi cấu hình chương trình / chính sách vẫn nguyên.
2. Xoá dòng reward `rank` khỏi chương trình → ngừng tích điểm xét hạng.
3. `recompute_all_tiers()`, đối chiếu snapshot pha 0 — phải khớp 100%.
4. Dòng ledger `rankmirror:*` để lại vô hại (không ladder nào trỏ tới), hoặc xoá theo
   `event_ref LIKE 'rankmirror:%'`.

Revert code không ảnh hưởng dữ liệu. Không có migration nào để revert.

## Quyết định đã chốt

| # | Vấn đề | Chốt |
|---|---|---|
| 1 | ~~Ràng buộc mã hạng trùng trên 2 loại điểm~~ | ~~Làm migration~~ → **không còn cần**: mục 11 chuyển ladder tại chỗ nên không có mã trùng |
| 2 | Phạm vi backfill | **Chỉ năm hiện tại** — đủ để hạng không đổi |
| 3 | Tỉ lệ 2 loại điểm | **Giữ 1:1** khi cutover, chỉnh sau |
| 4 | Dấu hiệu "không tiêu được" | **`value_per_point` trống** |
| 5 | Điều chỉnh điểm thủ công | Mặc định **điểm tiêu dùng**, cho chọn loại khác (mục 9) |
| 6 | Hoàn đơn | **Trừ cả 2** loại điểm — hành vi hiện tại đã đúng, chỉ thêm test |

**Hai dấu hiệu, hai vai trò khác nhau** — không mâu thuẫn:
- `kind` = **phân loại**, nguồn sự thật duy nhất cho "loại điểm nào dùng xét hạng". Dùng ở
  `recompute_tier` (mục 1), scheduler (mục 4), validate (mục 8).
- `value_per_point` trống = **chốt chặn tiêu điểm**, đã có sẵn ở
  [order_payment.js:62](../../modules/loyalty/lib/order_payment.js#L62) và
  [:134](../../modules/loyalty/lib/order_payment.js#L134), không phải viết mới.

Mục 8 buộc `kind = 'rank' ⇒ value_per_point rỗng`, nên 2 dấu hiệu **không bao giờ lệch nhau**.

### Chốt bổ sung sau vòng review 2

| # | Vấn đề | Chốt |
|---|---|---|
| 7 | ~~Hoa/thường của hậu tố~~ | **Không còn áp dụng** — thay quy ước `code` bằng cột `kind` (enum) |
| 12 | Cách phân loại loại điểm | **Thêm cột `kind`** (`spend`/`rank`, default `spend`) thay cho quy ước hậu tố `_xh` |
| 8 | `created_at` của dòng mirror | Nắn bằng `UPDATE` trong transaction của `award_points`; cần cho **báo cáo tháng**, không cần cho hạng |
| 9 | maturity/expiry của loại `rank` | Ép `NULL`, bỏ nhánh check-available/FEFO (mục 13) |
| 10 | Lịch sử hạng năm cũ | Chuyển **hết** sang loại `rank` để UX liền mạch; chấp nhận **mất khả năng reconstruct** trước năm nay |
| 11 | Dashboard | Thêm domain lọc `kind <> 'rank'` cho widget giá trị; `tier.snapshot` lọc **chỉ** `kind = 'rank'` (mục 14) — **sau khi** expose `point_kind` ở 3 view |

### Chốt bổ sung sau vòng review 3

| # | Vấn đề | Chốt |
|---|---|---|
| 13 | `recompute_tier` cần bản ghi loại điểm | Đổi chữ ký nhận `pt`, không `findById` bên trong — 2 caller đã có sẵn (mục 1) |
| 14 | Guard `balance_after < 0` | **Bỏ** cho loại `rank` — 2 phiếu trả từng phần cộng dồn >100% vẫn làm throw (mục 13) |
| 15 | `remaining` của dòng `rank` | Ép **`NULL`** — bất biến tầng ghi thay cho 4 filter phải-nhớ (mục 13); mục 4 hạ thành hàng rào |
| 16 | Kiểu cột `kind` | Model khai literal `'VARCHAR(10)'` khớp migration, **không** dùng `SHORT_STRING` (= `VARCHAR(50)` → `ALTER` mỗi deploy) |
| 17 | Widget dashboard | **Domain lọc** theo mục 14 — 2 series khiến người đọc cộng nhầm `total_earned`, nhãn nào cũng không cứu được thói quen đọc tổng |

### Chốt bổ sung sau vòng review 4

| # | Vấn đề | Chốt |
|---|---|---|
| 18 | `migrate_remaining.js` phá `remaining = NULL` | Guard `kind <> 'rank'` ở bước 1–2 + comment đầu file (mục 15a) |
| 19 | View thứ 4 `point.balance.monthly` | Cũng phải expose `point_kind` — nhưng tốn thêm 1 JOIN vì view này không join `loyalty_point_type` (mục 14) |

**Không còn câu nào mở.**
