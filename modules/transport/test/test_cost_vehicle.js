const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const TpCostVehicle = require('../models/tp.cost.vehicle.js');
const { models } = require('template-core');

// Regression test cho bug: "invalid input syntax for type json"
// Model có 5 cột JSONB (labor, rental, fuel, toll, maintenance). Base _write KHÔNG
// stringify JS array → node-pg convert sang Postgres array → Postgres báo
// "invalid input syntax for type json". Fix: write() override stringify trước khi
// đẩy xuống super.write(). Test bắt giá trị truyền vào base để verify đã stringify.

const JSON_FIELDS = ['labor', 'rental', 'fuel', 'toll', 'maintenance'];

function makeModel() {
    const fakeDb = {
        pool: {},
        app: { logger: { info() {}, warn() {}, error() {}, debug() {} } },
        getModel: () => ({ columns: [], tableName: 'x' }),
    };
    return new TpCostVehicle(fakeDb);
}

describe('TpCostVehicle.write — JSONB serialization', () => {
    let model;
    let captured;
    let originalBaseWrite;

    beforeEach(() => {
        model = makeModel();
        captured = undefined;
        // super.write() resolves tới Model.prototype.write — patch để bắt args
        originalBaseWrite = models.Model.prototype.write;
        models.Model.prototype.write = async function (args) {
            captured = args;
            return { id: 1, ...args };
        };
    });

    afterEach(() => {
        models.Model.prototype.write = originalBaseWrite;
    });

    it('should stringify JSONB array fields before passing to base write', async () => {
        const labor = [{ name: 'Tài xế', amount: 5000000 }];
        const fuel = [{ name: 'Dầu DO', amount: 3000000 }];
        await model.write({ vehicle: 1, period: '2026-06-01', labor, fuel, status: 1 });

        assert.equal(typeof captured.labor, 'string');
        assert.equal(typeof captured.fuel, 'string');
        assert.deepEqual(JSON.parse(captured.labor), labor);
        assert.deepEqual(JSON.parse(captured.fuel), fuel);
    });

    it('should produce valid JSON for every JSONB field', async () => {
        const args = { vehicle: 1, period: '2026-06-01', status: 1 };
        for (const f of JSON_FIELDS) args[f] = [{ name: f, amount: 1 }];
        await model.write(args);

        for (const f of JSON_FIELDS) {
            assert.equal(typeof captured[f], 'string', `${f} phải là chuỗi JSON`);
            assert.doesNotThrow(() => JSON.parse(captured[f]), `${f} phải parse được`);
        }
    });

    it('should serialize empty arrays as "[]"', async () => {
        await model.write({ vehicle: 1, period: '2026-06-01', labor: [], status: 1 });
        assert.equal(captured.labor, '[]');
    });

    it('should NOT add JSONB fields that were not provided (partial update)', async () => {
        await model.write({ id: 1, status: 80 });
        for (const f of JSON_FIELDS) {
            assert.equal(captured[f], undefined, `${f} không được tự thêm khi update riêng status`);
        }
    });

    it('should leave non-JSONB fields untouched', async () => {
        await model.write({ vehicle: 7, period: '2026-06-01', total_km: 1234, status: 1 });
        assert.equal(captured.vehicle, 7);
        assert.equal(captured.total_km, 1234);
        assert.equal(captured.status, 1);
    });

    it('should not stringify a null JSONB field', async () => {
        await model.write({ vehicle: 1, period: '2026-06-01', labor: null, status: 1 });
        assert.equal(captured.labor, null);
    });
});
