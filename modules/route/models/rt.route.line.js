const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { isValidFreq, normalizeWeekdays } = require('../lib/freq');
const { hasDuplicateCustomerInRoute } = require('../lib/validators');
const required = true;

/**
 * rt.route.line — Điểm bán trong tuyến + tần suất (F1/F2/F4/F8) + thứ trong tuần + thứ tự ghé.
 */
class RtRouteLine extends Model {
    constructor(db) {
        super('rt_route_line', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            route: { datatype: DATATYPES.INTEGER, required, label: 'Tuyến', relationship: { model: 'rt.route', ondelete: 'CASCADE' } },
            customer: { datatype: DATATYPES.INTEGER, required, label: 'Điểm bán', relationship: { model: 'wh.customer' } },
            freq: { datatype: DATATYPES.SHORT_STRING, label: 'Tần suất' },
            weekdays: { datatype: DATATYPES.JSONB, label: 'Thứ trong tuần' },
            sequence: { datatype: DATATYPES.INTEGER, label: 'Thứ tự' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: 'true', label: 'Đang dùng' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }

    async write(args, options) {
        if (args.freq && !isValidFreq(args.freq)) {
            throw new Error(`Tần suất "${args.freq}" không hợp lệ (F1/F2/F4/F8)`);
        }
        if (args.weekdays !== undefined) {
            args.weekdays = normalizeWeekdays(args.weekdays);
        }
        if (args.route && args.customer) {
            const existing = await this.search([['route', '=', args.route]]);
            if (hasDuplicateCustomerInRoute(existing, args.customer, args.id)) {
                throw new Error('Điểm bán đã tồn tại trong tuyến này');
            }
        }
        // Core _write chưa serialize JSONB → mảng JS bị pg gửi dạng Postgres array '{2}'
        // gây lỗi "invalid input syntax for type json". Truyền chuỗi JSON cho cột weekdays.
        const writeArgs = Array.isArray(args.weekdays)
            ? Object.assign({}, args, { weekdays: JSON.stringify(args.weekdays) })
            : args;
        const result = await this._write(writeArgs, options);
        if (result && typeof result.weekdays === 'string') {
            try { result.weekdays = JSON.parse(result.weekdays); } catch (e) { /* giữ nguyên */ }
        }
        return result;
    }

    /**
     * Ghi tombstone (rt_tombstone) khi xoá để sync_delta trả deleted.route_lines (Contract §1.2).
     * Lấy id + route trước khi xoá để con trỏ delta của App lọc theo tuyến của sale.
     */
    async remove(domains, options) {
        let rows = [];
        try {
            rows = await this.search(domains, { fields: ['id', 'route'] });
        } catch (e) {
            rows = [];
        }
        const result = await super.remove(domains, options);
        if (rows.length) {
            const Tomb = this.db.getModel('rt.tombstone');
            const at = new Date();
            for (const r of rows) {
                await Tomb.write({ model: 'rt.route.line', ref_id: r.id, route: r.route, at });
            }
        }
        return result;
    }
}

module.exports = RtRouteLine;
