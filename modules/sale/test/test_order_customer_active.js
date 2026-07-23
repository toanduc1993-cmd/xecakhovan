const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const SaleOrder = require('../models/sale.order');
const SaleQuotation = require('../models/sale.quotation');

/* Không cho tạo đơn hàng / báo giá cho KH đã ngưng hoạt động (wh_customer.active = false).
 *
 * Chặn ở sale.order._do_write vì MỌI kênh đặt hàng (web, App CVKD, App Member, đồng bộ
 * nhanh.vn/cnv, tp.order) đều đi qua sale.order.write — 1 chỗ chặn phủ hết.
 *
 * Ranh giới quan trọng: chỉ chặn khi CHỌN KH (tạo mới, hoặc đổi KH trên đơn đang sửa). Đơn cũ
 * giữ nguyên KH thì vẫn phải sửa/duyệt/giao được cho xong dù KH đã ngưng sau đó. */

const SENTINEL = new Error('PASSED_CUSTOMER_CHECK');

const ACTIVE = { id: 1, code: 'KH001', name: 'KH đang bán', active: true };
const INACTIVE = { id: 2, code: 'KH002', name: 'KH đã ngưng', active: false };
const LEGACY = { id: 3, code: 'KH003', name: 'KH cũ', active: null }; // tạo trước migration active

function makeSelf(customers, current_order) {
    const byId = {};
    for (const c of customers) byId[c.id] = c;
    const stubs = {
        // Dừng ngay SAU khi qua cửa kiểm KH — đủ để phân biệt "chặn" với "cho qua",
        // khỏi phải dựng toàn bộ phần tính tiền/khuyến mãi phía sau.
        'sale.price': { findById: async () => ({ id: 9 }), is_available: async () => { throw SENTINEL; } },
        'sale.price.item': { first: async () => null },
        'res.sequence': { findById: async () => ({}), generate: async () => 'SO0001' },
        'wh.storer.user': { has_access: async () => true },
        'wh.customer': { findById: async (id) => byId[id] || null },
        'sale.order.line': { search: async () => [] },
    };
    const self = Object.create(SaleOrder.prototype);
    self.db = { getModel: (name) => stubs[name] || {} };
    self.context = { user: { username: 'tester', party_id: 5 } };
    self.user = { username: 'tester', party_id: 5 };
    self.findById = async () => current_order;
    return self;
}

const draft = (data) => Object.assign({ sale_price: 9, owner: 1, lines: [] }, data);

describe('sale.order · chặn tạo đơn cho KH ngưng hoạt động', () => {
    it('should reject khi tạo đơn mới cho KH đã ngưng', async () => {
        const self = makeSelf([ACTIVE, INACTIVE]);
        await assert.rejects(
            () => SaleOrder.prototype._do_write.call(self, draft({ customer: INACTIVE.id })),
            /E505.*KH002.*ngưng hoạt động/);
    });

    it('should cho tạo đơn khi KH đang hoạt động', async () => {
        const self = makeSelf([ACTIVE, INACTIVE]);
        await assert.rejects(
            () => SaleOrder.prototype._do_write.call(self, draft({ customer: ACTIVE.id })),
            /PASSED_CUSTOMER_CHECK/);
    });

    it('should cho tạo đơn với KH cũ chưa có cờ active (null) — coi như đang hoạt động', async () => {
        const self = makeSelf([LEGACY]);
        await assert.rejects(
            () => SaleOrder.prototype._do_write.call(self, draft({ customer: LEGACY.id })),
            /PASSED_CUSTOMER_CHECK/);
    });

    it('🔺 should NOT chặn đơn CŨ giữ nguyên KH đã ngưng — vẫn phải sửa/giao cho xong', async () => {
        const self = makeSelf([ACTIVE, INACTIVE], { id: 100, status: 1, customer: INACTIVE.id });
        await assert.rejects(
            () => SaleOrder.prototype._do_write.call(self, draft({ id: 100, customer: INACTIVE.id })),
            /PASSED_CUSTOMER_CHECK/);
    });

    it('should reject khi ĐỔI KH của đơn đang sửa sang KH đã ngưng', async () => {
        const self = makeSelf([ACTIVE, INACTIVE], { id: 100, status: 1, customer: ACTIVE.id });
        await assert.rejects(
            () => SaleOrder.prototype._do_write.call(self, draft({ id: 100, customer: INACTIVE.id })),
            /E505.*KH002/);
    });
});

function makeQuotationSelf(customers, current_quotation) {
    const byId = {};
    for (const c of customers) byId[c.id] = c;
    const stubs = {
        // has_access là mốc dừng: nằm ngay sau cửa kiểm KH, trước phần giao dịch DB.
        'wh.storer.user': { has_access: async () => { throw SENTINEL; } },
        'res.sequence': { findById: async () => ({}), generate: async () => 'BG0001' },
        'wh.customer': { findById: async (id) => byId[id] || null },
        'sale.quotation.line': { search: async () => [] },
        product: { findById: async () => ({ salable: true }) },
    };
    const self = Object.create(SaleQuotation.prototype);
    self.db = { getModel: (name) => stubs[name] || {} };
    self.context = { user: { username: 'tester', party_id: 5 } };
    self.user = { username: 'tester', party_id: 5 };
    self.findById = async () => current_quotation;
    return self;
}

const quote = (data) => Object.assign({ owner: 1, lines: [] }, data);

describe('sale.quotation · chặn tạo báo giá cho KH ngưng hoạt động', () => {
    it('should reject khi tạo báo giá mới cho KH đã ngưng', async () => {
        const self = makeQuotationSelf([ACTIVE, INACTIVE]);
        await assert.rejects(
            () => SaleQuotation.prototype.write.call(self, quote({ customer: INACTIVE.id })),
            /E505.*KH002.*không thể tạo báo giá/);
    });

    it('should cho tạo báo giá khi KH đang hoạt động', async () => {
        const self = makeQuotationSelf([ACTIVE, INACTIVE]);
        await assert.rejects(
            () => SaleQuotation.prototype.write.call(self, quote({ customer: ACTIVE.id })),
            /PASSED_CUSTOMER_CHECK/);
    });

    it('🔺 should NOT chặn báo giá CŨ giữ nguyên KH đã ngưng — vẫn phải sửa/gửi cho xong', async () => {
        const self = makeQuotationSelf([INACTIVE], { id: 50, status: 1, customer: INACTIVE.id, meta: {} });
        await assert.rejects(
            () => SaleQuotation.prototype.write.call(self, quote({ id: 50, customer: INACTIVE.id })),
            /PASSED_CUSTOMER_CHECK/);
    });

    it('should reject khi ĐỔI KH của báo giá đang sửa sang KH đã ngưng', async () => {
        const self = makeQuotationSelf([ACTIVE, INACTIVE], { id: 50, status: 1, customer: ACTIVE.id, meta: {} });
        await assert.rejects(
            () => SaleQuotation.prototype.write.call(self, quote({ id: 50, customer: INACTIVE.id })),
            /E505.*KH002/);
    });
});

describe('sale.order._assert_customer_active', () => {
    it('should bỏ qua khi không có customer — không nổ vì tra id rỗng', async () => {
        const self = makeSelf([]);
        await SaleOrder.prototype._assert_customer_active.call(self, null);
        await SaleOrder.prototype._assert_customer_active.call(self, 0);
    });
});
