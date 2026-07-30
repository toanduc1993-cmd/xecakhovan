const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const BtnetProductCategory = require('../models/bt.product.category');

/**
 * G20 (is_oem) và Hàng Phân phối (is_other) là 2 nhóm của CÙNG một cặp đối soát trong
 * Báo cáo đối soát KPI BTNet → phải chặn tại khâu cấu hình, vì báo cáo cố tình KHÔNG áp
 * ưu tiên ngầm (xem btd.collection.detail).
 *
 * Dựng instance trần: _assert_group_exclusive chỉ dùng this.first().
 */
function makeModel(currentRow) {
    const model = Object.create(BtnetProductCategory.prototype);
    model.reads = 0;
    model.first = async () => { model.reads++; return currentRow || null; };
    return model;
}

const ERR = /không thể vừa là G20 vừa là Hàng Phân phối/;

describe('bt.product.category — cặp G20 / Hàng Phân phối', () => {
    it('should reject a product flagged as both G20 and Hang Phan phoi', async () => {
        const model = makeModel();
        await assert.rejects(
            () => model._assert_group_exclusive({ id: 5, is_oem: true, is_other: true }),
            ERR
        );
    });

    it('should accept a product in exactly one of the two groups', async () => {
        const model = makeModel();
        await model._assert_group_exclusive({ id: 5, is_oem: true, is_other: false });
        await model._assert_group_exclusive({ id: 5, is_oem: false, is_other: true });
    });

    it('should accept a product in neither group (chua phan loai)', async () => {
        const model = makeModel();
        await model._assert_group_exclusive({ id: 5, is_oem: false, is_other: false });
    });

    it('should reject a partial update that turns an existing Phan phoi product into G20', async () => {
        // Chỉ gửi is_oem: phải đọc bản ghi hiện tại mới thấy xung đột.
        const model = makeModel({ id: 5, is_oem: false, is_other: true });
        await assert.rejects(() => model._assert_group_exclusive({ id: 5, is_oem: true }), ERR);
        assert.equal(model.reads, 1, 'phải merge với bản ghi hiện tại trước khi kiểm tra');
    });

    it('should allow a partial update that clears the conflicting flag', async () => {
        const model = makeModel({ id: 5, is_oem: false, is_other: true });
        await model._assert_group_exclusive({ id: 5, is_other: false });
    });

    it('should not read the DB when both flags are supplied', async () => {
        const model = makeModel({ id: 5, is_oem: true, is_other: true });
        await model._assert_group_exclusive({ id: 5, is_oem: true, is_other: false });
        assert.equal(model.reads, 0);
    });

    it('should not block a create with no id and only one flag', async () => {
        const model = makeModel();
        await model._assert_group_exclusive({ is_oem: true });
        assert.equal(model.reads, 0, 'chưa có id thì không có gì để merge');
    });

    it('should block writes through _write, not only direct validation', async () => {
        const model = makeModel();
        let wrote = false;
        // super._write của Model — patch qua prototype chain của instance.
        Object.setPrototypeOf(model, Object.create(BtnetProductCategory.prototype, {
            _write: { value: async () => { wrote = true; return {}; } },
        }));
        model.first = async () => null;
        await assert.rejects(() => BtnetProductCategory.prototype._write.call(model, {
            id: 5, is_oem: true, is_other: true,
        }), ERR);
        assert.equal(wrote, false, 'không được ghi khi cấu hình sai');
    });
});

describe('bt.product.category — cặp Tính KPI / Không tính KPI', () => {
    it('should declare is_kpi as a tri-state field with no default', () => {
        const src = require('node:fs').readFileSync(
            require('node:path').join(__dirname, '..', 'models', 'bt.product.category.js'), 'utf8');
        const line = src.split('\n').find(l => l.includes('is_kpi:'));
        assert.ok(line, 'thiếu field is_kpi');
        // default: false sẽ trộn "chưa khai báo" với "khai báo là không tính KPI".
        assert.ok(!line.includes('default'),
            'is_kpi KHÔNG được có default — NULL là trạng thái chưa phân loại');
    });
});
