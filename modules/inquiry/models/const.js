const auth = require('../auth');

const INQUIRY_STATUS = {
    NEW: {
        id: 'NEW', text: 'Mới', edit: true, 
        color: '',
        allows: ['line:insert', 'line:update', 'line:delete', 'product:insert', 'product:update', 'product:delete'],
    },
    PROCESSING: {
        id: 'PROCESSING', text: 'Đang thực hiện', edit: true,
        color: 'kt-badge--info',
        allows: ['line:insert', 'line:update', 'line:delete', 'product:insert', 'product:update', 'product:delete'],
    },
    QUOTED: {
        id: 'QUOTED', text: 'Đã tạo báo giá', edit: true,
        allows: ['line:update', 'product:insert', 'product:update', 'product:delete'],
    },
    COMPLETED: {
        id: 'COMPLETED', text: 'Hoàn thành',
        auth: auth.COMPLETE,
        edit: false,
        allows: [],
    },
    CANCELED: {
        id: 'CANCELED', text: 'Đã hủy', 
        edit: false,
        allows: [],
    },
}
//Mới, Đã chọn hàng, Cần check giá, Chờ giá NCC, Hoàn thành.
const INQUIRY_LINE_STATUS = {
    NEW: {
        id: 'NEW', text: 'Mới',
        color: ['kt-badge--info'],
        edit: true,
        allows: ['line:insert', 'line:update', 'line:delete', 'product:insert', 'product:update', 'product:delete'],
    },
    SELECTED: {
        id: 'SELECTED', text: 'Đã chọn hàng',
        color: ['kt-badge--info'],
        edit: true,
        allows: ['line:insert', 'line:update', 'product:insert', 'product:update', 'product:delete'],
    },
    PRICE_CHECK: {
        id: 'PRICE_CHECK', text: 'Cần check giá',
        color: ['kt-badge--warning'],
        edit: true,
        allows: ['line:insert', 'line:update', 'product:insert', 'product:update', 'product:delete'],
    },
    PRICE_AWAIT: {
        id: 'PRICE_AWAIT', text: 'Chờ giá nhà cung cấp',
        color: ['kt-badge--warning'],
        edit: true,
        allows: ['line:insert', 'line:update', 'product:insert', 'product:update', 'product:delete'],
    },
    COMPLETED: {
        id: 'COMPLETED', text: 'Hoàn thành',
        color: ['kt-badge--success'],
        edit: true,
        allows: ['line:insert', 'line:update', 'product:insert', 'product:update', 'product:delete'],
    },
    QUOTED: {
        id: 'QUOTED', text: 'Đã báo giá',
        color: ['kt-badge--success'],
        allows: [],
    },
}

module.exports = {
    INQUIRY_STATUS,
    INQUIRY_LINE_STATUS,
}