# Ghi chú cho team APP — Nhận ĐÚNG nguồn KPI của sale

Mục tiêu: App Sale hiển thị **KPI được gán** cho nhân viên (chỉ tiêu + doanh số sau CK + breakdown G20/Phân phối + % đạt) lấy từ **module KPI**, không nhầm với "KPI cuối ngày" đơn giản.

## ⚠️ Có 2 nguồn KPI khác nhau — dùng đúng cái

| | **Nguồn ĐÚNG (KPI được gán)** | KPI cuối ngày (đơn giản) |
|---|---|---|
| Gọi | `kpi.assignment.my_scorecard` | `rt.mobile.daily_kpi` / briefing |
| Nội dung | Chỉ tiêu + **Doanh số sau CK** + **Thực thu** + **% đạt** + breakdown **G20/Phân phối** | Chỉ có target doanh số (bt.target) + số điểm thăm + độ phủ (hardcode 80%) |
| Nguồn tính | Module KPI (`auto_metrics`) — số liệu chuẩn, realtime | Tính nhanh, KHÔNG phải KPI được gán |
| Khi cần "KPI của sale" | ✅ **DÙNG CÁI NÀY** | ❌ Không dùng cho màn KPI |

## API lấy KPI của sale (nguồn đúng)

**Endpoint:**
```
POST /api/v1/kpi.assignment/my_scorecard
Content-Type: application/json
Authorization: <token của sale, quyền rt_mobile>

Body:
{ "args": [ { "period": "2026-07", "from": "2026-07-01", "to": "2026-07-15" } ] }
```
- `period` (bắt buộc): kỳ chọn chỉ tiêu, dạng `YYYY-MM`.
- `from` / `to` (tuỳ chọn, `YYYY-MM-DD`): thu hẹp cửa sổ tính **thực đạt**. Bỏ trống → trọn tháng của `period`.
- **Không cần truyền id nhân viên** — server tự lấy sale đang đăng nhập (`this.user.id`).

**Response (rút gọn):**
```json
{
  "period": "2026-07",
  "from": "2026-07-01",
  "to": "2026-07-15",
  "saleman": 123,
  "saleman_name": "Nguyễn Văn A",
  "role": "GDKD | GSBH | NVKD",
  "items": [
    {
      "code": "CHANNEL_REVENUE | REVENUE_COLLECTED | COMBO_KEY | CUST_REPEAT | ...",
      "kpi": "Doanh số kênh (giám đốc)",
      "unit": "VNĐ | combo | khách hàng",
      "target": 12000000000,          // chỉ tiêu (theo tháng)
      "actual": 9221018402,           // THỰC THU kế toán (mẫu số tính %)
      "revenue": 9353421100,          // DOANH SỐ SAU CK (gồm VAT)
      "pct": 76.8,                    // % đạt (trên thực thu)
      "missing": false,
      "source": "auto | manual",
      "live": true,                   // true = tạm tính realtime, chưa chốt
      "owner": 7, "owner_name": "BTNET1",
      "lines": [                      // breakdown theo loại hàng
        { "key": "oem",  "label": "Hàng G20",       "target": 2400000000, "actual": 70379508, "revenue": 69777600,   "pct": 2.9 },
        { "key": "khac", "label": "Hàng Phân phối", "target": 9600000000, "actual": 9150638893, "revenue": 9283643500, "pct": 95.3 }
      ]
    },
    {
      "code": "COMBO_KEY",
      "kpi": "Số lượng Combo trọng điểm",
      "unit": "combo",
      "target": 5,                    // tổng chỉ tiêu (per_combo = tổng qty; total/all = combo_total)
      "actual": 4,                    // tổng SL combo bán ra trong kỳ
      "revenue": null,                // KPI số lượng → không có doanh số
      "pct": 80,
      "missing": false,
      "source": "auto",
      "live": true,
      "lines": [                      // breakdown TỪNG combo
        { "key": "combo:101", "label": "CB01 — Combo Khởi nghiệp", "target": 3, "actual": 3, "pct": 100 },
        { "key": "combo:202", "label": "CB02 — Combo Mở rộng",    "target": 2, "actual": 1, "pct": 50 }
      ]
      // Chế độ 'total'/'all': lines[].target = null, lines[].pct = null (chỉ xem thực đạt từng combo).
    }
  ]
}
```

## Danh sách mã KPI (`code`) — chốt để App map giao diện

| `code` | Tên KPI | `unit` | Nguồn | Có `lines`? | Có `revenue`? |
|---|---|---|---|---|---|
| `REVENUE_COLLECTED` | Doanh số | VNĐ | auto (realtime) | ✅ theo loại hàng (`oem`/`khac`) | ✅ |
| `CHANNEL_REVENUE` | Doanh số kênh (giám đốc — chỉ role GDKD) | VNĐ | auto (realtime) | ✅ theo loại hàng (`oem`/`khac`) | ✅ |
| `COMBO_KEY` | Số lượng Combo trọng điểm | combo | auto (realtime) | ✅ từng combo (`combo:<id>`) | `null` |
| `CUST_REPEAT` | Số lượng khách hàng mua lại | khách hàng | auto (realtime) | `null` | `null` |
| `CUST_NEW_QUALIFIED` | Khách hàng mới | khách hàng | **manual** (quản lý nhập tay) | `null` | `null` |

- App map `code` → slot/icon giao diện; **đừng map theo `kpi` (tên)** vì tên có thể đổi.
- Gặp `code` lạ (KPI thêm sau) → render dạng chung: tên + target + actual + pct, không vỡ màn.
- KPI nào được trả về phụ thuộc **bản gán của từng sale trong kỳ** — không phải sale nào cũng đủ 5 mã.

## Quy ước hiển thị (khớp web)
- **Chỉ tiêu** = `target`; **Doanh số sau CK** = `revenue`; **Thực thu kế toán** = `actual`; **% đạt** = `pct` (tính trên `actual`).
- `missing = true` (chưa có số liệu: KPI manual chưa nhập, hoặc nguồn tính lỗi) → hiển thị `—` cho actual/revenue/pct.
- `revenue` / `lines[].revenue` có thể `null` với KPI không phải doanh số (vd KPI số combo, khách mua lại) → hiển thị `—`.
- `live = true` → gắn nhãn "tạm tính" (số tính realtime tại thời điểm gọi, chưa chốt).
- Breakdown loại hàng: **G20 = `oem`**, **Hàng Phân phối = `khac`** (đã gộp cả nhóm chưa phân loại + phí/chiết khấu đơn trả).

## Lưu ý cập nhật mới (BE, không đổi contract)
- **KPI Combo trọng điểm (`COMBO_KEY`)**: đơn tính vào KPI khi **đã xác nhận** (loại đơn nháp / đã tách / huỷ) **và đã thanh toán ít nhất 1 phần** (không cần chờ thanh toán đủ). Số combo trên App tăng ngay khi đơn được thu tiền một phần. → App **không cần sửa**, contract giữ nguyên.
- **Doanh số sau CK của kênh (GĐKD)** nay = `oem + khac + other`; breakdown: **G20 = oem**, **Phân phối = khac + other**. Chỉ tiêu vẫn chia theo tỉ lệ (vd 20/80). → App **không cần sửa**, chỉ cần gọi `my_scorecard` như trên là nhận đúng số mới.
- Nếu App đang hiển thị KPI từ `daily_kpi` → chuyển sang `my_scorecard` để có doanh số sau CK theo G20/Phân phối.

## Lỗi thường gặp
- Thiếu `period` → `"Thiếu kỳ (period)"`.
- Token không có quyền `rt_mobile` → bị chặn quyền.
- Chưa đăng nhập → `"Chưa xác định tài khoản đăng nhập"`.
