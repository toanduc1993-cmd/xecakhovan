# Prompt — Agent: Bắt đầu việc mới từ nhánh `prod` (quy trình git)

> Tech lead chốt: nhánh DMS đã merge → **dọn nhánh cũ**, mọi việc mới **tách nhánh từ `prod`**. Dùng prompt này MỞ ĐẦU mỗi phiên làm việc mới (cả repo BE `lilog1-prod` lẫn App `btnet-saleman`). Điền `<TÊN_NHÁNH_MỚI>` + mô tả việc trước khi đưa cho agent.

---

Trước khi làm bất cứ thay đổi nào, thiết lập nhánh làm việc đúng quy trình mới (nguồn chính = `prod`):

1. **Lưu việc dở (nếu có):** `git status`. Nếu đang có thay đổi chưa commit mà KHÔNG thuộc việc mới → dừng và báo tôi (đừng tự stash/bỏ).
2. **Cập nhật prod mới nhất:**
   ```
   git checkout prod
   git pull origin prod
   ```
3. **Tạo nhánh mới TỪ prod:**
   ```
   git checkout -b <TÊN_NHÁNH_MỚI>
   ```
   (đặt tên theo việc, vd `route/unlimited-app`, `route/map-fix`). Xác nhận `git branch --show-current` = `<TÊN_NHÁNH_MỚI>` và nhánh này xuất phát từ `prod` (`git log --oneline -1` trùng đỉnh prod).
4. **Làm việc** trên nhánh mới. Commit nhỏ, rõ nghĩa. Khi xong: `git push -u origin <TÊN_NHÁNH_MỚI>` rồi mở PR vào `prod`.

## Quy tắc
- **KHÔNG** commit trực tiếp lên `prod` (và `dev`). Mọi thay đổi qua nhánh tính năng → PR vào `prod`.
- **KHÔNG** dùng lại nhánh cũ đã merge (vd `DMS`, `KPI`) để làm tiếp — luôn tách nhánh mới từ `prod`.
- **KHÔNG tự xóa nhánh** nào trừ khi tôi yêu cầu rõ. Việc dọn nhánh cũ tôi/tech lead làm riêng.
- Nếu `git pull` bị conflict hoặc prod đã đi xa khỏi nhánh hiện tại → báo tôi, đừng tự ý merge/rebase đè.

## Việc của phiên này
<MÔ_TẢ_VIỆC — vd: nối cờ "tuyến không giới hạn" vào luồng App today_route (TODO còn lại của guide 22), kèm test + lint>

## DoD
- Đúng nhánh: `git branch --show-current` = `<TÊN_NHÁNH_MỚI>`, tách từ `prod` mới nhất.
- BE: `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh + `npm run lint` sạch.
- App: `flutter analyze` 0 error/warning + `flutter test` pass.
- Push nhánh + mở PR vào `prod`. Kết thúc: tóm tắt thay đổi + kết quả test/lint + link PR.
