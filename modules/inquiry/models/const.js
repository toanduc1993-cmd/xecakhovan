const auth = require('../auth');

const INQUIRY_STATUS = {
    NEW: {
        id: 'NEW', text: 'Mới', edit: true, 
        color: '',
    },
    PROCESSING: {
        id: 'PROCESSING', text: 'Đang thực hiện', edit: true,
        color: 'kt-badge--info',
    },
    QUOTED: {
        id: 'QUOTED', text: 'Đã tạo báo giá', edit: true,
    },
    COMPLETED: {
        id: 'COMPLETED', text: 'Hoàn thành',
        auth: auth.COMPLETE,
        edit: false,
    },
    CANCELED: {
        id: 'CANCELED', text: 'Đã hủy', 
        edit: false,
    },
}

//Mới, Đã chọn hàng, Cần check giá, Chờ giá NCC, Hoàn thành.
const INQUIRY_LINE_STATUS = {
    NEW: {
        id: 'NEW', text: 'Mới',
        color: ['kt-badge--info'],
        edit: true,
    },
    SELECTED: {
        id: 'SELECTED', text: 'Đã chọn hàng',
        color: ['kt-badge--info'],
        edit: true,
    },
    PRICE_CHECK: {
        id: 'PRICE_CHECK', text: 'Cần check giá',
        color: ['kt-badge--warning'],
        edit: true,
    },
    PRICE_AWAIT: {
        id: 'PRICE_AWAIT', text: 'Chờ giá nhà cung cấp',
        color: ['kt-badge--warning'],
        edit: true,
    },
    COMPLETED: {
        id: 'COMPLETED', text: 'Hoàn thành',
        color: ['kt-badge--success'],
        edit: true,
    },
    QUOTED: {
        id: 'QUOTED', text: 'Đã báo giá',
        color: ['kt-badge--success'],
    },
}

module.exports = {
    INQUIRY_STATUS,
    INQUIRY_LINE_STATUS,
}