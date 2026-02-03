const SALE_PRICE_UPDATE_PRICE = {
    ALLOW: 0,
    DISALLOW: 1,
    ALLOW_HIGHER: 2,
    _properties: {
        0: { text: 'Cho phép sửa giá', id: 0 },
        1: { text: 'Không cho phép sửa giá', id: 1 },
        2: { text: 'Cho phép sửa giá cao hơn', id: 2 },
    }
}
const SALE_PRICE_OPT_EXCLUSIVE = {
    DISALLOW: 0,
    ALLOW: 1,
    ALLOW_WARNING: 2,
    _properties: {
        0: { text: 'Không cho phép chọn sản phẩm ngoài bảng giá', id: 0 },
        1: { text: 'Có thể chọn sản phẩm ngoài bảng giá', id: 1 },
        2: { text: 'Có thể chọn sản phẩm ngoài bảng giá, kèm cảnh báo', id: 2 },
    }
}

module.exports = {
    SALE_PRICE_UPDATE_PRICE,
    SALE_PRICE_OPT_EXCLUSIVE
}