# Loyalty Module

## Tổng quan

Module quản lý chương trình tích điểm (loyalty). Mỗi chương trình gắn theo chủ hàng (`wh.storer`), có thời gian áp dụng và 3 thành phần có thể cắm rút qua provider pattern: **điều kiện**, **phần thưởng**, **trigger**.

## Cấu trúc thư mục

```
modules/loyalty/
├── lib/
│   ├── engine.js         # Evaluate program: check conditions → compute rewards
│   └── ledger.js         # Ghi sổ điểm, FEFO allocation, recompute tier
├── models/
│   ├── const.js           # TRIGGERS, CONDITIONS_LOGIC, REASONS
│   ├── loyalty.member.js
│   ├── loyalty.member.tier.js
│   ├── loyalty.point.transaction.js
│   ├── loyalty.point.adjustment.js  # Service điều chỉnh thủ công + import (tableless)
│   ├── loyalty.point.type.js
│   ├── loyalty.program.js
│   ├── loyalty.program.condition.js
│   ├── loyalty.program.reward.js
│   ├── loyalty.tier.js
│   ├── loyalty.tier.history.js
│   └── loyalty.kpi.js     # KPI view models
├── providers/
│   ├── base.js            # BaseCondition, BaseReward, BaseTrigger
│   ├── index.js           # Provider registry (register, create, has, describe)
│   ├── conditions/        # customer_group, member_tier, product, product_category, product_combo
│   ├── rewards/           # fixed_points, order_value_points, product_value_points, combo_value_points, run_program
│   └── triggers/          # order_created, birthday, established_date, manual
├── test/                  # Unit tests (node:test)
├── scripts/
│   └── migrate_remaining.js
├── docs/
│   └── readme.md
├── views/                 # Pug templates
├── worker.js              # Event handlers (sale.order:update, sale.order.return:update)
├── scheduler.js           # Bull daily job: birthday/established_date triggers + expire_points
├── controller.js          # Express routes
├── auth.js                # Permission definitions
└── index.js               # Module entry point
```

## Khái niệm

| Khái niệm | Model | Mô tả |
|---|---|---|
| **Loại điểm** | `loyalty.point.type` | Global (`owner` NULL → balance theo customer) hoặc Owner-scoped (balance theo member) |
| **Hạng thành viên** | `loyalty.tier` | Gắn 1 loại điểm, ngưỡng `min_points`. Tự cập nhật sau mỗi giao dịch |
| **Chương trình** | `loyalty.program` | Trigger + N điều kiện (AND/OR) + N phần thưởng + thời gian áp dụng |
| **Thành viên** | `loyalty.member` | Cặp (owner, customer). Unique constraint |
| **Giao dịch điểm** | `loyalty.point.transaction` | Append-only ledger: `points`, `balance_after`, `remaining` |

## Flow tích điểm

```
Event (đơn hàng / scheduler)
  │
  ├── 1. Worker/Scheduler nhận event
  ├── 2. Tìm programs active cho trigger + owner
  ├── 3. engine.evaluate(program, ctx, db)
  │       ├── Check conditions (AND / OR)
  │       └── Calculate rewards → [{point_type, points}]
  ├── 4. Idempotency check (event_ref unique index)
  └── 5. ledger.award_points(db, {...})
          ├── Lock row (SELECT ... FOR UPDATE)
          ├── Compute balance_after
          ├── If deduct: FEFO allocation (remaining field)
          ├── INSERT transaction row
          └── recompute_tier()
```

## FEFO (First Expiry First Out)

Khi trừ điểm (`points < 0`), hệ thống phân bổ trừ theo thứ tự:

1. **Source TX** (nếu có): ưu tiên trừ `remaining` của giao dịch gốc (dùng cho return deduct)
2. **FEFO**: trừ từ giao dịch hết hạn sớm nhất (`expires_at ASC NULLS LAST`)
3. Chỉ trừ giao dịch **đã mature** (`matures_at <= NOW()`) và **chưa hết hạn** (`expires_at > NOW()`)

Cột `remaining` trên mỗi award TX theo dõi số điểm chưa tiêu. Khi `remaining = 0`, TX không còn khả dụng.

**Exception**: `EXPIRY_DEDUCT` — khi scheduler xử lý điểm hết hạn, `skipExpiryCheck = true` cho source_tx (vì TX đó đã hết hạn).

## Triggers

| Trigger | Source | Mô tả |
|---|---|---|
| `order_created` | Event `sale.order:update` | Khi đơn hàng chuyển sang trạng thái cấu hình |
| `birthday` | Bull daily job | Quét `wh_customer.birthday` mỗi ngày |
| `established_date` | Bull daily job | Quét `wh_customer.established_at` mỗi ngày |
| `manual` | Delegation từ `run_program` reward | Chỉ chạy khi được gọi từ chương trình khác |

## Providers

### Conditions

| Provider | Mô tả | Config |
|---|---|---|
| `customer_group` | Khách hàng thuộc nhóm | `{customer_groups: [{id}]}` |
| `member_tier` | Hạng thành viên (query `loyalty_member_tier`) | `{tiers: [{id}]}` |
| `product` | Đơn hàng chứa sản phẩm | `{products: [{id}]}` |
| `product_category` | Đơn hàng chứa nhóm SP | `{categories: [{id}]}` |
| `product_combo` | Loại SP combo/non-combo | `{mode: 'any_combo'\|'only_combo'\|...}` |

### Rewards

| Provider | Mô tả | Config |
|---|---|---|
| `fixed_points` | Điểm cố định | `{points}` |
| `order_value_points` | Theo giá trị đơn | `{per_amount, points_per_step, max_points?, field?}` |
| `product_value_points` | Theo giá trị SP cụ thể | `{products: [{id}], per_amount, points_per_step, include_discount?}` |
| `combo_value_points` | Theo giá trị hàng combo | `{per_amount, points_per_step, max_points?}` |
| `run_program` | Chạy chương trình khác | `{program_id}` (target phải là trigger `manual`) |

### Thêm provider mới

```js
const loyalty = require('../loyalty/providers');
loyalty.register('condition', 'my_custom',
    require('./my_custom'),
    { label: 'Điều kiện riêng', view: 'cond_my_custom' });
```

## Soft Delete

`loyalty_program` và `loyalty_tier` sử dụng soft delete qua cột `deleted_at`:
- `remove()` set `deleted_at = NOW()` thay vì DELETE
- `search()` tự động filter `deleted_at IS NULL`
- Scheduler và `recompute_tier` cũng filter `deleted_at`

## Concurrency

- **Ledger**: `SELECT ... FOR UPDATE` trên TX mới nhất theo scope (member/customer) → serialise concurrent writes
- **FEFO**: `FOR UPDATE` trên từng source TX khi deduct → tránh double-spend
- **member.ensure**: catch unique constraint violation (`23505`) + retry lookup
- **Event lock**: `db.lock('loyalty-event:' + event_id)` (Redlock) cho worker events

## Idempotency

- **Order trigger**: `event_ref = order:${program}:${order}:${reward_id}`
- **Birthday/established**: `event_ref = ${trigger}:${customer}:${YYYY-MM-DD}:${reward_id}`
- **Expiry deduct**: `event_ref = expiry:${tx_id}` (unique index)
- Unique index trên `(program, event_ref, point_type) WHERE event_ref IS NOT NULL`

## Maturity & Expiry

- **`matures_at`**: điểm chỉ khả dụng sau ngày này (ví dụ: +7 ngày)
- **`expires_at`**: điểm hết hạn sau ngày này
- Config: `loyalty.maturity_days` / `loyalty.expires_days` (res.setting), override per-program qua `trigger_config`
- Scheduler chạy `expire_points()` mỗi ngày, batch 500, loop đến hết

## Balance

| Hàm | Ý nghĩa |
|---|---|
| `current_balance(member, pt)` | `balance_after` của TX mới nhất = tổng tích lũy |
| `available_balance(member, pt)` | `SUM(remaining)` của TX matured + non-expired = điểm khả dụng |
| `pending_points(member, pt)` | `SUM(remaining)` của TX chưa mature = điểm chờ |

## Điều chỉnh điểm thủ công & Import

Model service `loyalty.point.adjustment` (KHÔNG có bảng riêng — mọi ghi nhận đi qua
`ledger.award_points` với `reason = manual_adjust`, khả dụng ngay). Yêu cầu quyền
`loyalty_adjust` (`auth.ADJUST`).

- **Từng thành viên (UI)**: màn hình Thành viên (list) và Chi tiết thành viên có nút
  *Điều chỉnh* mở modal cộng/trừ điểm theo loại điểm. Gọi RPC
  `EXECUTE → loyalty.point.adjustment.adjust({ owner, customer, point_type, points, note, expires_at })`.
- **Hàng loạt (Excel)**: nav *Import điểm* (`loyalty-import`) dùng wizard `system:import`.
  Cột Excel (định danh theo **mã**):

  | Cột | Bắt buộc | Ý nghĩa |
  |---|---|---|
  | `owner_code` | ✓ | Mã chủ hàng (`wh.storer.code`) |
  | `customer_code` | ✓ | Mã khách hàng (`wh.customer.code`) — tạo member nếu chưa có |
  | `point_type_code` | ✓ | Mã loại điểm (ưu tiên của chủ hàng, fallback global) |
  | `points` | ✓ | Số điểm, dương = cộng / âm = trừ |
  | `note` | | Ghi chú (lưu vào `meta.note`) |
  | `expires_at` | | Ngày hết hạn (tuỳ chọn) |

> ⚠️ **Không idempotent**: mỗi lần điều chỉnh/mỗi dòng import là một bút toán mới.
> Chạy lại cùng file import sẽ **cộng lại** điểm. Trừ điểm chịu kiểm tra số dư khả dụng (FEFO).
> Mọi thao tác kiểm tra `wh.storer.user.has_access(owner)` — chỉ tác động chủ hàng user có quyền.

## Tests

```bash
node --test modules/loyalty/test/*.js
```

| File | Nội dung | Tests |
|---|---|---|
| `test_rewards.js` | 4 reward providers | 16 |
| `test_conditions.js` | 5 condition providers | 21 |
| `test_engine.js` | Engine evaluate (AND/OR, sub-program, circular) | 10 |
| `test_ledger.js` | FEFO allocation, award/deduct, has_awarded | 12 |
| `test_adjustment.js` | Adjust thủ công, import, tenant isolation | 12 |

## Migration

Khi deploy lần đầu với FEFO (cột `remaining`):

```bash
DATABASE_URL=... node modules/loyalty/scripts/migrate_remaining.js
```

Script backfill `remaining` cho các TX cũ dựa trên `points` trừ đi các deduction đã phân bổ.

## Cấu hình (res.setting)

| Key | Mô tả | Default |
|---|---|---|
| `loyalty.maturity_days` | Số ngày chờ mature | `0` (mature ngay) |
| `loyalty.expires_days` | Số ngày hết hạn | `0` (không hết hạn) |
| `loyalty.order_trigger.default_status` | Status order trigger fire | `80` (Hoàn thành) |
| `loyalty.scheduler.cron` | Cron expression cho daily job | `0 1 * * *` (1:00 sáng) |
