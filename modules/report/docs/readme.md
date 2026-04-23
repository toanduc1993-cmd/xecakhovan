# Report

## Pivot

Cấu hình meta như sau:

```json
{
    "meta": {
    "pivot": {
      "key": "product_code",
      "sort_header": true, //sap xep header theo truong _sortkey
      "values": [
        "quantity",
        "price"
      ],
      "columns": [
        "product_code",
        "product_name",
        "product_unit"
      ],
      "group_by": [
        "week_number"
      ],
      "total_label": "Tổng tháng", //optional. thêm 1 cột tổng ở cuối.
      "subtotal": ["product_code"],
      "summary": true, //Thêm 1 dòng tổng ở cuối.
      //Thêm 1 cột tăng trưởng so với kỳ trước.
      //Hiện tại chỉ có thể chạy nếu group_by theo 1 trường.
      "calculate": {
        "type": "percent_diff", 
        //percent_change  
        //nếu là percent_diff thì lấy value_kỳ này - value trước/value trước, 
        //nếu là percent_change thì lấy value kỳ này/value trước
        "label": "Tăng trưởng",
        "value": "value",
        "format": "number:0[.]0%"
      },
    }
  }
}
```

---

## Dashboard Visuals

Mỗi visual trong dashboard được cấu hình qua 2 field:
- **size**: Bootstrap col class (`col-md-6`, `col-md-4`, `col-md-12`, …) — xác định độ rộng trong 12-column grid
- **options**: JSON object chứa toàn bộ config của visual

### Grid system

Dashboard dùng 12-column CSS Grid. `size` hỗ trợ cả fixed và auto:

| `size` | Mô tả |
|---|---|
| `col-md-N` (N = 1-12) | Fixed span N cột |
| `col`, `col-md`, `col-lg`, `col-sm` | Auto — chia đều phần còn lại của row (giống `.col` Bootstrap) |
| rỗng hoặc không khớp | Default `6` |

Thuộc tính row/grid trong `options`:

| Thuộc tính | Mô tả | Ví dụ |
|---|---|---|
| `row` | Gom visuals cùng số row vào 1 hàng (rõ ràng, không auto-wrap) | `1` |
| `row_break` | Bắt đầu row mới trước visual này | `true` |
| `grid_row_span` | Visual chiếm N hàng dọc | `2` |
| `auto_height` | Visual không fill chiều cao cell (co theo nội dung) | `true` |

Row grouping (ưu tiên theo thứ tự): `options.row` → `options.row_break` → auto-wrap khi sum span vượt 12.

```
size: "col-md-6"       → chiếm 6/12 cột (nửa màn hình)
size: "col-md-12"      → chiếm 12/12 cột (full width)
size: "col-md"         → auto, chia đều với các col khác trong row
options.row: 1         → cùng row 1 với các visual khác có row=1
options.grid_row_span: 2  → chiếm 2 hàng dọc (tall chart)
options.auto_height: true → không kéo dãn chiều cao
```

### Tabs

Dashboard có thể chia nhiều tab qua `dashboard.options.tabs`:

```json
{
  "tabs": [
    { "id": "overview", "label": "Overview" },
    { "id": "analysis", "label": "Analysis" }
  ]
}
```

Mỗi visual gán vào 1 tab qua `visual.options.tab = "<tab-id>"`.

| `options.tab` | Hành vi |
|---|---|
| `"<tab-id>"` match | Chỉ hiện trong tab đó |
| `"*"` | **Pin** — hiện trên MỌI tab, render ở grid phía trên tab bar |
| chưa set (khi dashboard có tabs) | Mặc định vào tab đầu tiên |
| (dashboard không khai báo `tabs`) | Tab bar ẩn, render tất cả như cũ |

**Lưu ý**: chuyển tab sẽ unmount chart cũ + mount chart mới → re-fetch data. Backend cache (`use_cache: true`) giảm cost cho repeat tab visits.

---

### chart-plot

Biểu đồ đường/cột dùng Flot.js. Phù hợp cho timeseries theo ngày/tuần.

```json
{
  "data": [
    {
      "report": 1,
      "x": "date",
      "y": "revenue",
      "seri": "category",
      "label": "Doanh thu",
      "domains": [["status", "=", "done"]]
    }
  ],
  "timeseries": "date",
  "timefill_unit": "day",
  "stack": true,
  "fill_line": false,
  "show_percent": false,
  "chart": {}
}
```

| Field | Mô tả |
|---|---|
| `data[].report` | ID của `rp_basic` |
| `data[].x` | Field dùng làm trục X |
| `data[].y` | Field dùng làm trục Y (giá trị) |
| `data[].seri` | Field dùng để phân nhóm series |
| `data[].label` | Tên mặc định khi không có `seri` |
| `data[].domains` | Domain filter cố định cho data source này |
| `timeseries` | Tên field thời gian (bật time mode trên X) |
| `timefill_unit` | Đơn vị điền 0 cho ngày thiếu: `day`, `month`, `week`, `year` |
| `stack` | Biểu đồ dạng stacked |
| `show_percent` | Hiển thị % trong tooltip |
| `chart` | Override Flot.js options thô |

---

### chart-bar

Biểu đồ cột dùng ApexCharts. Hỗ trợ cả category và timeseries.

```json
{
  "data": [
    {
      "report": 2,
      "x": "group_name",
      "y": "member_count",
      "seri": "group_name"
    }
  ],
  "timefill_unit": "month",
  "stack": true,
  "show_percent": true,
  "height": 360,
  "columnWidth": "55%",
  "colors": ["#3b82f6", "#10b981", "#f59e0b"]
}
```

| Field | Mô tả |
|---|---|
| `timefill_unit` | `month`/`day`/`week`/`year` → format nhãn X theo thời gian, điền 0 cho tháng thiếu |
| `stack` | Stacked bar |
| `show_percent` | Hiển thị % trong data label và tooltip |
| `height` | Chiều cao chart (px), mặc định 360 |
| `columnWidth` | Độ rộng cột, mặc định `"55%"` |
| `colors` | Mảng màu cho từng series |

Khi có `timefill_unit`: X tự động format theo đơn vị (`MM/YYYY`, `DD/MM`, …).
Khi không có `timefill_unit` và không có `timeseries`: X là category string.

---

### chart-pie

Biểu đồ tròn dùng Flot.js.

```json
{
  "report": 3,
  "x": "group_name",
  "y": "member_count",
  "seri": "group_name"
}
```

---

### chart-number

Số lớn hiển thị KPI đơn giản, có so sánh với kỳ trước.

```json
{
  "data": [{ "report": 4, "y": "total_revenue" }],
  "growth": true
}
```

| Field | Mô tả |
|---|---|
| `data[].report` | ID `rp_basic` |
| `data[].y` | Field giá trị |
| `growth` | So sánh với kỳ trước, mặc định `true`. Set `false` để tắt |

Giá trị tự động format: `K` (nghìn), `M` (triệu), `B` (tỷ), `T` (nghìn tỷ).

---

### chart-kpi

KPI Card có icon, tên, giá trị, subtext (optional) và % tăng trưởng so với kỳ trước.

```json
{
  "data": [{ "report": 5, "y": "member_count", "growth": true }],
  "subtext": { "report": 5, "y": "buyer_ratio", "format": "percent", "digits": 0, "suffix": " có đơn" },
  "icon": "flaticon-diamond",
  "domains": []
}
```

| Field | Mô tả |
|---|---|
| `data[].report` | ID `rp_basic` |
| `data[].y` | Field giá trị |
| `data[].growth` | Hiển thị % tăng trưởng, mặc định `true` |
| `icon` | Class icon (flaticon, fa, …), mặc định `flaticon-diamond` |
| `subtext` | (optional) hiển thị dòng phụ dưới giá trị chính. Có thể là string tĩnh, object single-value, hoặc object ratio cross-report |

Subtext — single value:
```json
{ "report": 5, "y": "buyer_ratio", "format": "percent", "digits": 0, "suffix": " có đơn" }
```
- `report` — ID rp_basic (mặc định = `data[0].report`)
- `y` — field giá trị lấy từ report

Subtext — ratio cross-report (numerator / denominator):
```json
{
  "numerator":   { "report": 7, "y": "buyers_with_order" },
  "denominator": { "report": 5, "y": "total_members" },
  "multiplier": 100, "format": "percent", "digits": 0, "suffix": " có đơn"
}
```
- `numerator.report/y`, `denominator.report/y` — 2 nguồn khác nhau
- `multiplier` — nhân kết quả (VD: 100 cho %)

Common params:
- `format` — `short` (K/M/B/T, mặc định), `number`, `decimal`, `percent`
- `digits` — số chữ số thập phân cho `decimal`/`percent`
- `prefix` / `suffix` — chuỗi trước/sau giá trị
- `template` — thay `{value}` bằng giá trị đã format (VD: `"{value} visit/member"`)

Tên card lấy từ field **name** của visual (không phải options).

---

### chart-map

Heatmap địa lý dùng Goong.io. Yêu cầu cấu hình `maptiles_key` trong Settings.

```json
{
  "data": [
    {
      "report": 6,
      "domains": []
    }
  ]
}
```

Report cần trả về các field: `lat`, `lng` (bắt buộc), `customer_name`, `group_name`, `province` (optional cho popup).

---

### chart-filter-buttons

Nút bấm filter nhanh. Bấm nút → áp domain filter cho toàn dashboard. Bấm lại → bỏ filter.

```json
{
  "auto_height": true,
  "buttonClass": "btn-outline-primary",
  "buttons": [
    {
      "label": "BTNET Phú Thọ",
      "domain": ["group_id", "=", 12],
      "class": "btn-primary"
    },
    {
      "label": "BTNET Đà Nẵng",
      "domain": ["group_id", "=", 15]
    }
  ]
}
```

| Field | Mô tả |
|---|---|
| `auto_height` | Luôn set `true` để visual không bị kéo dãn chiều cao |
| `buttonClass` | Class mặc định cho tất cả button, mặc định `btn-primary` |
| `buttons[].label` | Tên hiển thị trên nút |
| `buttons[].domain` | Domain dạng `[field, operator, value]` |
| `buttons[].class` | Override class cho button riêng lẻ |

Khi `domain[2] === null`: button bị disabled (dùng khi group chưa tồn tại trong DB).

Nút active (đang filter): thêm class `active` (Bootstrap → màu darker).

**Khuyến nghị**: đặt visual này ở `ordering` thấp nhất để xuất hiện trên cùng dashboard, `size: "col-md-12"`.
