const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const core = require('template-core');
const Model = core.models.Model;

const BtRegionPrice = require('../models/bt.region.price');

/**
 * bt.region.price.write — coerce id (model-select) + default from_date + validate.
 * Stub Model.prototype.write (super.write) để bắt args đã làm sạch, không cần Postgres.
 */
let captured = null;
let origWrite;
before(() => {
    origWrite = Model.prototype.write;
    Model.prototype.write = async function (a) { captured = a; return { id: 1 }; };
});
after(() => { Model.prototype.write = origWrite; });

const self = { context: undefined };

describe('bt.region.price.write · tạo mới', () => {
    it('coerce object → id + default from_date khi thiếu', async () => {
        captured = null;
        await BtRegionPrice.prototype.write.call(self, {
            region_id: { id: 1, name: 'PT' }, group_id: { id: 2 }, sale_price_id: { id: 3 },
        });
        assert.equal(captured.region_id, 1);
        assert.equal(captured.group_id, 2);
        assert.equal(captured.sale_price_id, 3);
        assert.ok(captured.from_date instanceof Date); // default now
        assert.equal(captured.to_date, null);
    });

    it('nhận id thô + giữ from_date/to_date truyền vào', async () => {
        captured = null;
        await BtRegionPrice.prototype.write.call(self, {
            region_id: 1, group_id: 2, sale_price_id: 3, from_date: '2026-01-01', to_date: '2026-12-31',
        });
        assert.equal(captured.from_date, '2026-01-01');
        assert.equal(captured.to_date, '2026-12-31');
    });

    it('thiếu khu vực / nhóm / bảng giá → ném lỗi', async () => {
        await assert.rejects(() => BtRegionPrice.prototype.write.call(self, { group_id: 2, sale_price_id: 3 }), /khu vực/i);
        await assert.rejects(() => BtRegionPrice.prototype.write.call(self, { region_id: 1, sale_price_id: 3 }), /nhóm/i);
        await assert.rejects(() => BtRegionPrice.prototype.write.call(self, { region_id: 1, group_id: 2 }), /bảng giá/i);
    });
});
