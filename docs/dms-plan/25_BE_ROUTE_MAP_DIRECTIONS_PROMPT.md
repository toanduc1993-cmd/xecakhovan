# Prompt — Agent BACKEND: Bản đồ tuyến "bám đường thật" (Goong Directions, GĐ2)

> Copy khối dưới dán vào Claude Code tại project **lilog1-prod**. BE web admin — KHÔNG đụng App. Nối tiếp tab Bản đồ ở panel chi tiết tuyến (guide 23/24): thay polyline thẳng bằng đường **bám theo đường thật**.

---

Bạn là agent Backend dự án Đi tuyến (Lilog, nhánh DMS). Tab Bản đồ panel tuyến hiện vẽ **polyline thẳng nối theo seq**. Nâng lên **bám đường thật** bằng Goong Directions, **không expose services key ra client** (BE làm proxy). Xác nhận `git branch --show-current` = DMS.

## Hạ tầng đã có (TÁI DÙNG, đừng dựng lại)
- `modules/transport/lib/directions.js` → `DirectionsService(apiKey).getDirections(origin, orderedWaypoints)` trả `{ overview_polyline, legs, total_distance, total_duration }`. `overview_polyline` = chuỗi **encoded polyline bám đường** (thuật toán Google/precision 5).
- `modules/route/models/rt.route.js`: mẫu đọc key server-side `_distance_matrix()` (đọc `goong.enabled` + `goong.api_key` từ `res.setting`, chặn khi `-`) + `_line_points(routeId)` (điểm theo seq, đã kèm lat/lng).
- ⚠ **Hai key khác nhau:** `goong.maptiles_key` = render bản đồ, AN TOÀN cho client (đang dùng). `goong.api_key` = services (Directions/Matrix), **chỉ server-side** — đây là key cần dùng ở đây.

## Việc

### 1. BE — method `route_directions({ route })` (rt.route.js)
- Đọc key như `_distance_matrix` (cùng guard `goong.enabled`/`goong.api_key`); lấy điểm qua `_line_points(route)`, **lọc điểm có lat/lng**, giữ thứ tự seq.
- < 2 điểm có toạ độ → trả `{ ok:false, reason:'not_enough_points', coords:[] }` (client fallback nối thẳng).
- Gọi `getDirections(origin = điểm đầu, orderedWaypoints = các điểm còn lại)`.
- **Decode `overview_polyline` server-side** thành `coords = [[lng,lat], …]` (viết helper `decodePolyline(str, precision=5)` ~15 dòng trong `modules/route/lib/` hoặc dùng `@mapbox/polyline` nếu đã có trong deps — KHÔNG thêm dependency nặng nếu tránh được). Trả `[lng,lat]` để khớp goong-js/GeoJSON.
- Trả `{ ok:true, coords, total_distance_m, total_duration_s, skipped:[mã KH thiếu toạ độ] }`. **Không trả api_key.**
- **Cache** (Directions tốn quota): cache theo khoá = `route id + hash danh sách (line_id, seq)`; lưu ở `route.meta.directions_cache` hoặc cache tiến trình. Đổi seq/thêm/bớt điểm → cache vô hiệu. Thêm `?refresh=1` để bỏ qua cache khi cần.
- **Giới hạn waypoint** của Directions: nếu số điểm vượt ngưỡng an toàn (vd > 25) hoặc API lỗi → trả `{ ok:false, reason:'too_many'|'api_error', coords:[] }` (client fallback), log warn, KHÔNG ném lỗi làm gãy panel.

### 2. Client — tab Bản đồ (route-list.pug)
- Khi mở tab Bản đồ: gọi `rt.route/route_directions` với route hiện tại.
- `ok:true` → vẽ **line layer GeoJSON** (LineString từ `coords`) trên map goong-js (addSource + addLayer kiểu `line`), màu đường rõ, vẫn giữ pin đánh số theo seq + fitBounds. Hiện nhãn tổng **km/phút** (từ `total_distance_m`/`total_duration_s`).
- `ok:false` (bất kỳ reason) → **fallback nối thẳng theo seq như hiện tại** + chú thích nhỏ "đường nối thẳng (chưa bám đường)".
- Điểm trong `skipped` → đánh dấu "chưa có toạ độ".
- Client **không** đụng tới `goong.api_key`; chỉ dùng `MAPTILES_KEY` để render + coords do BE trả.

### 3. Test + DoD
- Test: `route_directions` < 2 điểm → `ok:false not_enough_points`; mock `DirectionsService.getDirections` trả 1 polyline mẫu → `coords` decode đúng (so vài điểm với giá trị kỳ vọng); cache hit không gọi lại service; đổi seq → cache miss; API lỗi → `ok:false api_error` (không ném).
- `decodePolyline` unit test với chuỗi encoded mẫu đã biết kết quả.
- `node --test modules/route/test/*.js modules/btnet/test/*.js` xanh; `npm run lint` sạch; `npm run dev` kiểm: mở tab Bản đồ một tuyến có toạ độ → đường **bám đường thật** + nhãn km/phút; tắt Goong (`goong.enabled=false`) hoặc key `-` → fallback nối thẳng, panel không gãy.
- Commit: `feat(route): bản đồ tuyến bám đường thật qua Goong Directions (BE proxy + decode)`. Đẩy nhánh DMS.
- Kết thúc: tóm tắt + kết quả test/lint + xác nhận services key KHÔNG lộ ra client.

## Ghi chú quota
- Directions tốn quota theo lần gọi → cache là bắt buộc. Có thể nối "Tối ưu thứ tự" (`rt.route/optimize` đã có) trước khi vẽ để đường gọn hơn — TÙY CHỌN, không bắt buộc ở GĐ2.
