/**
 * Cửa kiểm "khách hàng còn hoạt động không" dùng chung cho đơn hàng và báo giá.
 *
 * KH ngưng giao dịch không xoá được (còn đơn/công nợ lịch sử) → đánh dấu wh_customer.active =
 * false. Ẩn khỏi dropdown là lớp UX; đây là lớp chặn thật ở server cho mọi kênh (web, App CVKD,
 * App Member, đồng bộ nhanh.vn/cnv, tp.order) — tất cả đều đi qua sale.order.write /
 * sale.quotation.write.
 */

const ERROR_CODE = 'E505';

/**
 * @param {object} db - db instance của model gọi (this.db)
 * @param {number} customer_id
 * @param {string} action - mô tả hành động cho thông báo lỗi, vd 'tạo đơn hàng'
 * @throws nếu KH đã ngưng hoạt động
 */
async function assertCustomerActive(db, customer_id, action) {
    if (!customer_id) return;
    // getModel KHÔNG kèm context: member/CVKD không phải storer-user, truyền context của họ
    // vào sẽ mất quyền đọc KH — giống các chỗ tra KH khác trong module sale.
    const Customer = db.getModel('wh.customer');
    const customer = await Customer.findById(customer_id);
    // active == null: KH tạo trước migration active → coi như đang hoạt động.
    if (customer && customer.active === false) {
        throw new Error(`${ERROR_CODE}: Khách hàng ${customer.code} - ${customer.name} đã ngưng hoạt động, không thể ${action}`);
    }
}

module.exports = { assertCustomerActive, ERROR_CODE };
