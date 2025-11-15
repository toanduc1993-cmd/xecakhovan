const auth = require('../auth');

const VOUCHER_STATUSES = {
    ACTIVE: 1,
    USED: 2,
    LOCKED: 3,
    _properties: {
        1: { id: 1, text: 'Chưa sử dụng'},
        2: { id: 2, text: 'Đã sử dụng'},
        3: { id: 3, text: 'Khóa'},
    }
}

module.exports = {
    VOUCHER_STATUSES
}