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

const PROMO_STATUS = {
    FREE_PRODUCT: 1,
    DISCOUNT: 2,
    MANUAL_PROMO: 3, //sản phẩm KM tự thêm bằng tay
    SET_PRICE: 4,
    MANUAL_PRICE: 5, //User tự set giá
}

module.exports = {
    SALE_PRICE_UPDATE_PRICE,
    SALE_PRICE_OPT_EXCLUSIVE,
    PROMO_STATUS,
}