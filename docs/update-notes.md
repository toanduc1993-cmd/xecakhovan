## 0.7.0

- Phân quyền lại cho các vai trò có thể xem khách hàng. các vai trò nào đang có quyền xem ở kho thì có quyền xem khách hàng.
- node scripts/setup.js db --sync wh.inventory.buyer sale.promo sale.order wh.inventory.line wh.inventory res.unit product sale.gt.report
- node scripts/setup.js install warehouse