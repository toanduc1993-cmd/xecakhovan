# fix(route): 🔥 close coi checkout là đạt + tự ghi step checkout (78)

Nhánh `route/visit-close-checkout-implicit` (từ prod 1c8c86e1) → **prod**. Commit `153b3104`. Nối tiếp 77. **Không migration.**

## Lỗi prod 24/09
58 mục lỗi đồng bộ theo chuỗi: `visit.close` bị từ chối "Thiếu bước bắt buộc: checkout" → lượt treo → mọi `open` sau bị chặn → `save_step` huỷ theo. Nguyên nhân: App store 1.0.20 gửi `save_step(checkout)` và `close` không theo chuỗi; 77 đã nới `checkin` nhưng quên `checkout` (LOCKED_STEPS luôn ép required).

## Sửa
1. `close()` đẩy `'checkout'` vào savedSteps — checkout chính là close. Bước nghiệp vụ (stock_check/display_photo/note/order) và `store_closed` giữ nguyên.
2. `close()` sau khi DONE tự upsert step `checkout` `{saved_at, source:'close'}` best-effort (đối xứng 77); App gửi `save_step(checkout)` sau đó → upsert, không lỗi.
3. Contract §4.3: App không cần `save_step(checkout)` trước `close`.

## Test
`test_visit_close_checkout_implicit.js` (3): close không có step checkout → ok + step source close; thiếu stock_check → `missing_steps:['stock_check']`; close rồi save_step(checkout) → 1 bản ghi; ghi step lỗi không chặn; store_closed. 3 test cũ kỳ vọng "thiếu checkout" đổi sang thiếu bước nghiệp vụ. Toàn bộ: 1039 pass, 1 fail có sẵn (test_auth). Lint 0 error.

## Ops sau deploy (Việc 4)
```
node scripts/fix_visit_stuck.js list --hours 0
```
Sale bấm **Thử lại** mục "Check-out viếng thăm" trong bảng Đồng bộ (sẽ qua) → rồi Thử lại các mục "Check-in điểm bán". Lượt App đã huỷ theo (64B) → sale viếng thăm lại điểm đó. Sale không thao tác được:
```
node scripts/fix_visit_stuck.js close --visit <id> --reason "78 kẹt checkout" --yes
```

🤖 Generated with [Claude Code](https://claude.com/claude-code)
