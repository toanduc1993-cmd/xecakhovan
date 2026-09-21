## 0.7.0

- Phân quyền lại cho các vai trò có thể xem khách hàng. các vai trò nào đang có quyền xem ở kho thì có quyền xem khách hàng.
- node scripts/setup.js db --sync wh.inventory.buyer sale.promo sale.order sale.order.line wh.inventory.line wh.inventory res.unit product sale.gt.report lia.report.gt rp.basic sale.customer.group sale.customer.group.member
- node scripts/setup.js install warehouse


create index idx_sale_order on sale_order (created_at, status);
create index idx_wh_customer on wh_customer (code,name);

## 0.7.1

- node scripts/setup.js db --sync sale.order.return sale.gt.report

## 0.7.0

sale.gt.report lia.liabilities

## 1.0.0

Update node version 16

node scripts/setup.js db --init sys.schedule
node scripts/setup.js db --sync
node scripts/setup.js install product sale

node scripts/mro.js map-tinh -o ./assets/mro-provinces.json
node scripts/mro.js map-huyen -p ./assets/mro-provinces.json -o ./assets/mro-districts.json
node scripts/mro.js map-xa -d ./assets/mro-districts.json

## 1.0.1

db --sync pu.status pu.source.oem pu.order oem.order oem.order.map
install purchase

## 1.2.7

update OEM
1. backup table
```sql
CREATE TABLE tmp_supplier_product AS TABLE product_supplier_product;
```

2. Sync db: setup.js db --sync supplier.product
3. Copy data back

```sql
INSERT INTO product_supplier_product (product, supplier, price, updated_at, created_at)
SELECT product, supplier, price, updated_at, created_at FROM tmp_supplier_product;
```

next

```bash
node scripts/setup.js db --sync lia.bank.account lia.customer.payment lia.supplier.payment
```


## Phiếu thu từ sao kê

v1.2.48

```bash
node scripts/setup.js db --sync lia.customer.payment
```

# V1.4.0

- tich hop dms
- update don vi tinh
- cau hinh dms: tao service provider, setting.

## Update đơn vị tính

```sql
update res_unit set name = REGEXP_REPLACE(display_name, '\(.*\)$', '', 'g');
```

## Update tich hop utop

node scripts/setup.js db --sync product

```sql
update product set ecommerce_name = name;
```

## Barcode san pham
```
ALTER TABLE product ADD CONSTRAINT product_barcode_uniq UNIQUE (barcode);
```

# V1.6.0

update models:

node scripts/setup.js db --sync product product.combo combo.order combo.order.line

# Update thoi gian update cua cac dong co ton kho.

```sql
UPDATE wh_inventory_line set updated_at = sub.updated_at 
FROM (select max(updated_at) as updated_at, line_source as id from wh_inventory_line_out group by line_source) as sub 
WHERE sub.id = wh_inventory_line.id and wh_inventory_line.location is not null;
```
# Bảng kiểm soát rủi ro tồn kho cho đơn mua

Trang mới: mở từ nút cảnh báo trên toolbar trang đơn mua (`/admin/purchase/order-risk?order=<id>`).
Chỉ cảnh báo, KHÔNG chặn chuyển trạng thái đơn.

update models:

node scripts/setup.js db --sync pu.order.risk pu.order.risk.line

seed tham số chính sách (`res_setting` category `pu.risk`) — idempotent, không ghi đè giá trị đã sửa:

node scripts/setup.js install purchase

Cấp quyền mới cho nhóm người dùng liên quan:
- `pu_risk_view` — Xem kiểm soát rủi ro tồn kho
- `pu_risk_save` — Lưu giải trình rủi ro tồn kho

Cột giá trên trang tiếp tục ẩn theo quyền `pu_view_price` sẵn có.
