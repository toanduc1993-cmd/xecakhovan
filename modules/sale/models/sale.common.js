//mã vụ việc
const ISSUES_TYPES = {
    SELL: 0,
    PROMOTION_AUTO: 1,   //KM theo chương trình
    PROMOTION_MANUAL: 3, //sản phẩm KM tự thêm bằng tay
    SAMPLE: 4,
    GIFT: 5,
    CHANGE: 6,
    _properties: {
        0: {text: 'Bán', id: 0},
        1: {text: 'KM', id: 1},
        3: {text: 'KM', id: 3},
        4: {text: 'Mẫu', id: 4},
        5: {text: 'Biếu', id: 5},
        6: {text: 'Đổi', id: 6},
    },
}

const INVOICE_STATUS = {
    PENDING: 1,
    CREATED: 2,
    FAILED: 9
}

module.exports = {
    INVOICE_STATUS,
    ISSUES_TYPES,
    getIssueTypeText: function(type){
        if (ISSUES_TYPES._properties[type]){
            return ISSUES_TYPES._properties[type].text;
        }
        return 'Bán';
    }
}