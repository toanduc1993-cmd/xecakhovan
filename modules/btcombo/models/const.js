const auth = require('../auth');

const REGION_ROLES = {
    POS: 1,
    PROVINCE_HEAD: 2,
    _properties: {
        2: { id: 2, text: 'Quản lý tỉnh'}
    }
}

const ORDER_STATUSES = {
    SOLD: 'SOLD',
    CANCELED: 'CANCELED',
    _properties: {
        SOLD: {id: 'SOLD', text: 'Đã bán'},
        CANCELED: {id: 'CANCELED', text: 'Đã hủy'},
    }
}

module.exports = {
    REGION_ROLES,
    ORDER_STATUSES,
}