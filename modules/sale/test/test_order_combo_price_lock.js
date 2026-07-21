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

describe('[SaleOrder] quy giá dòng về ĐVCB — chống lọt giá thấp khi đặt theo đơn vị (thùng)', () => {
    // Regression đơn 74239 / DAUAN1012: 2 Thùng(factor 10) @ 270.000/thùng; bảng giá ALLOW_HIGHER,
    // giá bậc 300.000/thùng = 30.000/ĐVCB. Công thức ĐÚNG: line.price × quantity / qty_base.
    it('base_price = line.price × quantity / qty_base = 27.000/ĐVCB (KHÔNG phải 2.700.000)', () => {
        const line = { price: 270000, quantity: 2, qty_base: 20 };
        assert.equal(line.price * line.quantity / line.qty_base, 27000);
        // công thức CŨ (ngược) cho ra số phồng → nguồn gây lọt:
        assert.equal(line.price * line.qty_base / line.quantity, 2700000);
    });

    it('ALLOW_HIGHER: 27.000/ĐVCB < list 30.000 → CHẶN (trước đây lọt do base bị phồng)', () => {
        assert.throws(() => assertPrice(NORMAL, HIGHER, 30000, 27000, 0), /thấp hơn bảng giá/);
    });

    it('ALLOW_HIGHER: bán ĐÚNG giá bậc theo đơn vị (số lặp) → KHÔNG chặn oan (làm tròn 2 số)', () => {
        // list = 290000/15 = 19333.333…; base client làm tròn = 19333.33 → rounded bằng nhau
        assert.doesNotThrow(() => assertPrice(NORMAL, HIGHER, 290000 / 15, 19333.33, 0));
    });

    it('DISALLOW: base lệch list do float nhưng làm tròn bằng nhau → KHÔNG chặn oan', () => {
        assert.doesNotThrow(() => assertPrice(NORMAL, DISALLOW, 290000 / 15, 19333.33, 0));
    });
});
