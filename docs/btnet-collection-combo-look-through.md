# Báo cáo thu tiền — Combo "look-through" (tài liệu tham khảo, CHƯA áp dụng)

> Trạng thái: **chưa merge**. Bản đang chạy (`vw_bt_collection_detail`) phân loại
> mỗi line theo category của CHÍNH product trên line đó (đa nhóm, không loại trừ).
> Tài liệu này mô tả phần "nhìn xuyên combo" đã prototype + verify trên DB local
> nhưng quyết định CHƯA đưa vào — giữ lại để dùng trong tương lai.

## Bối cảnh

View `modules/btnet-dashboards/models/btd.collection.detail.js` phân loại từng
`sale_liability_line` vào 5 nhóm BTNET (combo / oem / khác / bậc thang / chưa phân
loại). Phân loại KHÔNG loại trừ lẫn nhau — 1 line cộng doanh số vào mọi nhóm áp
dụng, chấp nhận double tổng (đã chốt với business).

Cờ phân loại của product nằm ở `bt_product_category` (`is_oem`, `is_other`,
`is_bac_thang`), key theo `product.id`.

## Vấn đề: combo có 2 hình thái trong sale_liability_line

| Hình thái | sale_liability_line chứa gì | Ví dụ |
|---|---|---|
| **a) Tách thành phần** | mỗi component 1 line (`code` = component) | BTNET: COMBO UỐNG NGON → 3 line Khăn rút / Milo / Milo |
| **b) Để nguyên combo** | 1 line duy nhất (`code` = combo parent) | DH.000090: combo Dầu ăn Pack 3 → 1 line `DAUANPACK1` |

- Hình thái (a) chạy đúng với logic hiện tại: mỗi line tự phân loại theo category
  của component đó (vd Milo `is_other` → cộng cả combo lẫn khác).
- Hình thái (b) **sai/thiếu**: line chỉ là combo parent, mà combo parent thường
  KHÔNG gắn cờ `is_oem/is_other` (cờ nằm ở thành phần). → chỉ ra Combo, bỏ sót
  Khác/OEM dù thành phần (`DAUAN1012`, `DAUAN1018`) đều `is_oem + is_other`.

## Giải pháp: look-through xuống thành phần combo

Khi product CỦA LINE là combo parent, gộp thêm cờ phân loại của các thành phần
(`bool_or`). Cờ nhóm = cờ-của-line **OR** cờ-gộp-từ-thành-phần.

Điều kiện `pc.product = p_self.id` (product của chính line là combo) đảm bảo:
- Hình thái (a): `p_self` là component, không phải combo → LATERAL rỗng → giữ
  nguyên phân loại theo component (KHÔNG hồi quy).
- Hình thái (b): `p_self` là combo parent → gộp cờ từ thành phần.

### Patch SQL (đặt trong CTE `line_class`)

```sql
line_class AS (
    SELECT ll.liability,
           <line_value>,
           (ll.order_line_id IS NOT NULL
            AND EXISTS (SELECT 1 FROM product_combo pc WHERE pc.product = sol.product)) AS is_combo,
           (COALESCE(map_self.is_oem, false)       OR COALESCE(combo_cat.is_oem, false))       AS is_oem,
           (COALESCE(map_self.is_other, false)     OR COALESCE(combo_cat.is_other, false))     AS is_khac,
           (COALESCE(map_self.is_bac_thang, false) OR COALESCE(combo_cat.is_bac_thang, false)) AS is_bac_thang
    FROM sale_liability_line ll
    LEFT JOIN sale_order_line sol ON sol.id = ll.order_line_id
    LEFT JOIN product p_self ON p_self.code = ll.code
    LEFT JOIN bt_product_category map_self ON map_self.id = p_self.id
    LEFT JOIN LATERAL (
        SELECT bool_or(cc.is_oem)       AS is_oem,
               bool_or(cc.is_other)     AS is_other,
               bool_or(cc.is_bac_thang) AS is_bac_thang
        FROM product_combo pc
        JOIN bt_product_category cc ON cc.id = pc.item
        WHERE pc.product = p_self.id          -- chỉ kích hoạt khi line LÀ combo parent
    ) combo_cat ON true
),
```

> Lưu ý schema: `product_combo` dùng cột `item` (không phải `component`) để trỏ
> tới product thành phần.

## Kết quả verify trên DB local (lilog)

| Phiếu | Hình thái | Combo | OEM | Khác | Ghi chú |
|---|---|---|---|---|---|
| DH.000090 (`DAUANPACK1`) | b) để nguyên | 36.000 | 36.000 | 36.000 | look-through lấy cờ từ thành phần |
| PCN.2502.0004 | (a) + line lẻ | 650.000 | 686.000 | 686.000 | không hồi quy ca tách thành phần |

## Vì sao chưa merge

Quyết định nghiệp vụ — chốt phương án B (giữ phân loại theo product của chính
line). Nếu sau này muốn combo "để nguyên" lên đủ nhóm theo thành phần thì áp patch
trên + re-sync view + (theo rule) Arch Lead approve + UAT.

## Cách áp dụng lại

1. Chèn `LATERAL combo_cat` + sửa 3 biểu thức cờ như patch trên vào `line_class`.
2. Re-sync view: `node scripts/setup.js db --model btd.collection.detail --sync`.
3. Verify lại 2 hình thái combo (a) và (b) như bảng trên.
