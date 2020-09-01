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
    MANAGE: {text: "Quản trị", id: "stock_manage"},
    VIEW: {text: "Xem", id: "stock_view"},
    MANAGE_LOCATION: {text: "Quản trị danh sách kho", id: "model_stock.location_write"},
    MANAGE_INVENTORIES: {text: "Xuất nhập kho", id: "model_stock.inventory_write"},
    MANAGE_SUPPLIERS: {text: "Quản lý NCC", id: "model_supplier_write"},
    //TODO: tung loai xuat/nhap kho
    
};

module.exports = arr;