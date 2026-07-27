# Prompt gửi App Đi tuyến — Thay K1–K5 hardcode bằng KPI thật của NVKD

> Repo App: **btnet-saleman** (Flutter). Từ: BE lilog1 (module kpi).
> Mục tiêu: phần KPI trên App đang **hardcode K1–K5** → thay bằng **KPI thật của NVKD đang đăng nhập**,
> lấy từ hệ thống theo kỳ (tháng). BE đã làm xong, App chỉ cần gọi API + render.

## 0. Tóm tắt 1 dòng
Gọi `POST /api/v1/kpi.assignment/my_scorecard` (JWT của sale) với `{"period":"YYYY-MM"}` →
nhận danh sách KPI của chính sale đó (chỉ tiêu + thực đạt + %), render thay cho K1–K5 cứng.

## 1. API

```
POST /api/v1/kpi.assignment/my_scorecard
Authorization: Bearer <JWT của sale>
Content-Type: application/json

{ "period": "2026-06" }          // kỳ = tháng. (Tuỳ chọn: "from":"2026-06-01","to":"2026-06-15"
                                 //  để xem thực đạt trong khoảng ngày; mặc định trọn tháng.)
```

- Định danh sale **tự suy từ JWT** (this.user) — App KHÔNG cần gửi mã NVKD. Sale chỉ thấy KPI của mình.
- `period` bắt buộc, định dạng `YYYY-MM`.

### Response (envelope v1)
```jsonc
{
  "ok": true,
  "message": "Thành công!",
  "result": {
    "period": "2026-06",
    "from": null, "to": null,
    "saleman": 37,
    "saleman_name": "Cao Thị Việt",
    "items": [
      {
        "code": "CUST_REPEAT",                 // mã KPI ổn định — App map vào slot/icon của mình
        "kpi": "Số lượng khách hàng mua lại",   // tên hiển thị
        "unit": "khách hàng",
        "target": 75,                          // chỉ tiêu
        "actual": 40,                          // thực đạt (số thực thu kế toán)
        "revenue": null,                       // doanh số sau chiết khấu (chỉ có với KPI doanh số)
        "pct": 53.3,                           // % = thực đạt / chỉ tiêu
        "missing": false,                      // true = chưa có số liệu
        "source": "auto", "live": true,        // live=true: số tạm tính realtime (chưa chốt)
        "owner": null, "owner_name": null,     // chủ hàng (nếu KPI gán theo chủ hàng)
        "lines": null                          // breakdown (xem dưới)
      },
      {
        "code": "COMBO_KEY",
        "kpi": "Số lượng Combo trọng điểm", "unit": "combo",
        "target": 25, "actual": 12, "pct": 48, "missing": false, "live": true,
        "lines": [                             // breakdown TỪNG combo
          { "key": "combo:101", "label": "Combo Nhịp sống xanh", "target": 13, "actual": 7, "pct": 53.8 },
          { "key": "combo:202", "label": "Combo Tiệc nhẹ có ga", "target": 12, "actual": 5, "pct": 41.7 }
        ]
      },
      {
        "code": "REVENUE_COLLECTED",
        "kpi": "Doanh số", "unit": "VNĐ",
        "target": 2000000000, "actual": 1200000000, "revenue": 1300000000, "pct": 60, "live": true,
        "lines": [                             // breakdown theo loại hàng
          { "key": "combo", "label": "Combo", "target": 500000000, "actual": 400000000, "revenue": 420000000, "pct": 80 },
          { "key": "bac_thang", "label": "Bậc thang", "target": 1500000000, "actual": 800000000, "revenue": 850000000, "pct": 53.3 }
        ]
      }
    ]
  }
}
```

## 2. App cần làm

1. **Bỏ K1–K5 hardcode**, render động theo `result.items` (số lượng KPI tuỳ kỳ/cấu hình — KHÔNG cố định 5).
2. Mỗi item hiển thị: tên (`kpi`), **chỉ tiêu** (`target`), **thực đạt** (`actual`), **% đạt** (`pct`), đơn vị (`unit`).
   - Có thể dùng `code` để gắn icon/màu/thứ tự cố định cho từng loại KPI quen thuộc (CUST_REPEAT / COMBO_KEY /
     REVENUE_COLLECTED / CUST_NEW_QUALIFIED…). Item lạ (code mới) vẫn render được nhờ `kpi`/`unit`.
3. Nếu `lines` có → cho bung breakdown (từng combo / loại hàng) với target/actual/% riêng.
4. Trạng thái:
   - `missing=true` → "Chưa có số liệu".
   - `live=true` → có thể hiện nhãn "tạm tính" (số tự tính realtime, chưa chốt cuối kỳ).
5. `items` rỗng → "Kỳ này chưa được giao chỉ tiêu".
6. Số hiển thị: **làm tròn 1 chữ số thập phân** cho % (đồng bộ web).

## 3. Lưu ý
- **Cùng tài khoản:** account đăng nhập App = account được giao KPI trên web → sale thấy đúng KPI của mình.
- **Chủ hàng:** nếu 1 sale được giao KPI ở nhiều chủ hàng, sẽ có nhiều item cùng loại KPI khác `owner_name`.
- **% > 100** là bình thường (vượt chỉ tiêu) — đừng cắt ở 100 trong số liệu (chỉ cắt ở thanh tiến độ nếu muốn).
- Quyền: method cấp cho nhóm `rt_mobile` (sale App đã có) — không cần cấu hình thêm.

## 4. Kiểm chứng
Mở web **Kết quả KPI** (kỳ tương ứng, lọc đúng NVKD) → số chỉ tiêu/thực đạt/% phải **khớp** với App.
