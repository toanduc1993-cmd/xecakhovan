const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const SaleOrder = require('../models/sale.order');
const { SALE_PRICE_UPDATE_PRICE, PROMO_STATUS } = require('../models/const');

// _assert_line_price là hàm thuần (không dùng this/db) → gọi qua prototype với ctx rỗng.
const assertPrice = (product, saleprice, list, base, promo) =>
    SaleOrder.prototype._assert_line_price.call({}, product, saleprice, list, base, promo);

const COMBO = { is_combo: true, code: 'CB1', name: 'Combo 1' };
const NORMAL = { is_combo: false, code: 'P1', name: 'SP 1' };
const ALLOW = { opt_change_price: SALE_PRICE_UPDATE_PRICE.ALLOW };
const DISALLOW = { opt_change_price: SALE_PRICE_UPDATE_PRICE.DISALLOW };
const HIGHER = { opt_change_price: SALE_PRICE_UPDATE_PRICE.ALLOW_HIGHER };

describe('[SaleOrder] khoá giá combo — không cho sửa tay trong đơn', () => {
    it('COMBO: giá khác bảng giá → NÉM, kể cả opt_change_price = ALLOW', () => {
        assert.throws(() => assertPrice(COMBO, ALLOW, 10000, 9000, 0), /sửa giá combo/);
    });

    it('COMBO: giá đúng bảng giá → KHÔNG ném', () => {
        assert.doesNotThrow(() => assertPrice(COMBO, ALLOW, 10000, 10000, 0));
    });

    it('COMBO: lệch nhỏ do float, làm tròn 2 số → KHÔNG ném', () => {
        assert.doesNotThrow(() => assertPrice(COMBO, ALLOW, 10000, 10000.004, 0));
    });

    it('COMBO dưới KM đặt giá (SET_PRICE) → bỏ qua kiểm, KHÔNG ném dù lệch', () => {
        assert.doesNotThrow(() => assertPrice(COMBO, ALLOW, 10000, 0, PROMO_STATUS.SET_PRICE));
    });

    it('SP thường + opt ALLOW: sửa giá tự do → KHÔNG ném (khoá chỉ áp cho combo)', () => {
        assert.doesNotThrow(() => assertPrice(NORMAL, ALLOW, 10000, 8000, 0));
    });

    it('SP thường + opt DISALLOW: lệch giá → NÉM (giữ hành vi cũ)', () => {
        assert.throws(() => assertPrice(NORMAL, DISALLOW, 10000, 9000, 0), /Không được phép sửa giá/);
    });

    it('SP thường + opt ALLOW_HIGHER: bán thấp hơn → NÉM (giữ hành vi cũ)', () => {
        assert.throws(() => assertPrice(NORMAL, HIGHER, 10000, 9000, 0), /thấp hơn bảng giá/);
    });

    it('SP thường + opt ALLOW_HIGHER: bán cao hơn → KHÔNG ném', () => {
        assert.doesNotThrow(() => assertPrice(NORMAL, HIGHER, 10000, 11000, 0));
    });
});
