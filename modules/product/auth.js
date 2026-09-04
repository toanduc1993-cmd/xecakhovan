/**
 * Định nghĩa dánh sách các phân quyền có thể được sử dụng trong module.
 * ID của mỗi mục phải là duy nhất trong toàn bộ hệ thống, do vậy id cần được 
 * prefix bởi trên module để đảm bảo tính duy nhất.
 * 
 * Text sẽ được dùng để hiện thị trong bảng phân quyền.
 * 
 * Constant permissions được định nghĩa để tiện cho việc lấy id của mỗi quyền khi
 * cần truy vấn.
 */
const arr = {
    MANAGE: {text: "Quản trị sản phẩm", id: "model_product_write"},
    DELETE: {text: "Xóa sản phẩm", id: "product_del"},
    MANAGE_CATEGORY: {text: "Quản trị danh mục sản phẩm", id: "model_product.category_write"},
    MANAGE_MANUFACTURER: {text: "Quản trị nsx", id: "model_product.manufacturer_write"},
    MANAGE_ATTRIBUTE: {text: "Quản trị thuộc tính sản phẩm", id: "model_product.attribute_write"},
    MANAGE_UNIT: {text: "Quản trị đơn vị", id: "model_res.unit_write"},
    VIEW: {text: "Xem sản phẩm", id: "model_product_read"},
    VIEW_CATEGORY: {text: "Xem danh mục sản phẩm", id: "model_product.category_read"},
    VIEW_MANUFACTURER: {text: "Xem nsx", id: "model_product.manufacturer_read"},
    VIEW_ATTRIBUTE: {text: "Xem thuộc tính sản phẩm", id: "model_product.attribute_read"},
    VIEW_UNIT: {text: "Xem đơn vị", id: "model_res.unit_read"},
    VIEW_PRICE_HISTORY: {text: "Xem lịch sử giá", id: "product_view_price_history"},
    MANAGE_PRICE_HISTORY: {text: "Quản lý lịch sử giá", id: "product_write_price_history"},

    VIEW_ALL_SUPPLIER: {text: "Xem tất cả nhà cung cấp", id: "product_supplier_all"},
    VIEW_ALL_STORER: {text: "Xem tất cả chủ hàng", id: "wh_all_storer"}, //same value with module warehouse
    MANAGE_COMBO: {text: "Cập nhật combo đã có đơn", id: "product_combo_manage"},
    MANAGE_SUPPLIER: {text: "Quản lý nhà cung cấp", id: "product_supplier_manage"},
};

module.exports = arr;