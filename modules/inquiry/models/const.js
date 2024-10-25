const INQUIRY_STATUS = {
    NEW: {
        id: 'NEW', text: 'Mới', edit: true,
    },
    PROCESSING: {
        id: 'PROCESSING', text: 'Đang thực hiện', edit: true,
    },
    COMPLETED: {
        id: 'COMPLETED', text: 'Hoàn thành'
    }
}

//Mới, Đã chọn hàng, Cần check giá, Chờ giá NCC, Hoàn thành.
const INQUIRY_LINE_STATUS = {
    NEW: {
        id: 'NEW', text: 'Mới',
    },
    SELECTED: {
        id: 'SELECTED', text: 'Đã chọn hàng',
    },
    PRICE_CHECK: {
        id: 'PRICE_CHECK', text: 'Cần check giá'
    },
    PRICE_AWAIT: {
        id: 'PRICE_AWAIT', text: 'Chờ giá nhà cung cấp'
    },
    COMPLETED: {
        id: 'COMPLETED', text: 'Hoàn thành'
    }
}

module.exports = {
    INQUIRY_STATUS,
    INQUIRY_LINE_STATUS,
}