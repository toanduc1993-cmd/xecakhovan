const INV_STATUSES = {
    DRAFT: { id: 1, text: "Mới", edit: true },
    PROPOSAL: { id: 10, text: "_Proposal" },
    SHIPPABLE: { id: 11, text: 'Chờ xuất kho', edit: true },
    AWAIT_RECEIVE: { id: 12, text: 'Chờ nhập kho', edit: false }, //cho nhap kho combo, khong cho sua so luong.
    IN_RECEIVING: { id: 20, text: "Nhập một phần", edit: true },
    PARTLY_SHIPPED: { id: 21, text: "Xuất một phần", edit: true },
    SHIPPED: { id: 22, text: "Đã xuất kho" },
    COMPLETED: { id: 30, text: "Hoàn thành" },
    CANCELLED: { id: 99, text: "Hủy" },
}
const INV_LINE_STATUSES = {
    NEW: { id: 1, text: 'Mới' },
    SHIPPABLE: { id: 11, text: 'Chờ xuất kho' },
    SHIPPED: { id: 2, text: 'Đã xuất kho' },
    RECEIVED: { id: 3, text: 'Đã nhận' },
    PROPOSAL: { id: 9, text: 'Tạm giữ' },
    CANCELED: { id: 8, text: 'Hủy' },
}

const WAREHOUSE_TYPES = {
    SUPPLIER: {id: "supplier", text: "Supplier"},
    CUSTOMER: {id: "customer", text: "Customer"},
    WAREHOUSE: {id: "warehouse", text: "Warehouse"},
    DISTRIBUTION: {id: "distribution", text: "Distribution"},
    TRANSFER: {id: "transfer", text: "Trung chuyển"},
    BLACKHOLE: {id: "blackhole", text: "BLACK HOLE"},
    DROP: {id: "drop", text: "Drop"}
}

const auth = require('../auth');

const INV_OPERATIONS = {
    RECEIVE: {
        id: 1, text: "Nhập kho", key: 'receive', permission: auth.INV_INBOUND.id,
        sequence: "wh.inventory.in",
        states: [
            { source: [], action: "complete_in", action_text: "Hoàn thành" },
            { destination: [["type", "=", WAREHOUSE_TYPES.WAREHOUSE.id]] },
        ],
        types: [
            { id: 10, text: 'Nhập tồn kho' },
            { id: 11, text: 'Nhập điều chỉnh' },
            { id: 12, text: 'Nhập trả lại' },
            { id: 14, text: 'Nhập từ chủ hàng khác' },
            { id: 15, text: 'Nhập thành phẩm' },
            { id: 16, text: 'Nhập lại từ xuất mẫu/mượn' },
            { id: 17, text: 'Nhập hàng đổi' },
            { id: 18, text: 'Nhập combo' },
            { id: 19, text: 'Nhập thành phần combo' },
        ]
    },
    SHIP: {
        id: 2, text: "Xuất kho", key: 'ship', permission: auth.INV_OUTBOUND.id,
        sequence: "wh.inventory.out",
        states: [
            { source: [["type", "=", WAREHOUSE_TYPES.WAREHOUSE.id]], action: "complete_in_return", action_text: "Hoàn thành" },
            { destination: [] },
        ],
        types: [
            { id: 20, text: 'Xuất bán' },
            { id: 21, text: 'Xuất điều chỉnh' },
            { id: 22, text: 'Xuất hủy' },
            { id: 23, text: 'Xuất trả lại' },
            { id: 24, text: 'Xuất đổi chủ hàng' },
            { id: 25, text: 'Xuất mẫu/mượn' },
            { id: 26, text: 'Xuất nguyên liệu' },
            { id: 27, text: 'Xuất đổi hàng' },
            { id: 28, text: 'Xuất combo' },
            { id: 29, text: 'Xuất thành phần combo' },
        ]
    },
    INTERNAL: {
        id: 5, key: 'internal', permission: auth.INV_INTERNAL_SHIP,
        text: "Chuyển kho nội bộ",
        sequence: "wh.inventory.seq",
        states: [
            { source: [["type", "=", WAREHOUSE_TYPES.WAREHOUSE.id]], action: "to_transfer", action_text: "Xuất kho" },
            { destination: [["type", "=", WAREHOUSE_TYPES.WAREHOUSE.id]], }
        ],
        types: [
            { id: 50, text: 'Xuất điều chuyển nội bộ' },
            { id: 51, text: 'Sắp xếp kho' },
            { id: 52, text: 'Xuất đổi hàng' },
        ]
    },
}

const COMBO_ORDER_STATUSES = {
    DRAFT: 1,
    INV_REQUESTED: 10,
    ISSUED: 20,
    RECEIVED: 30,
    COMPLETED: 80,
    CANCELED: 90,
    _properties: {
        1:  { text: 'Mới', update: true},
        10: { text: 'Đã yêu cầu xuất kho'},
        20: { text: 'Đã xuất kho',},
        30: { text: 'Đã nhập kho',},
        80: { text: 'Hoàn thành'},
        90: { text: 'Hủy'},
    }
}

module.exports = {
    INV_STATUSES,
    INV_LINE_STATUSES,
    INV_OPERATIONS,
    WAREHOUSE_TYPES,
    COMBO_ORDER_STATUSES,
}