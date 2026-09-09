const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { isValidFreq, normalizeWeekdays } = require('../lib/freq');
const { hasDuplicateCustomerInRoute } = require('../lib/validators');
const { projectRouteLines } = require('../lib/route_bridge');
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
            weekdays: { datatype: DATATYPES.JSONB, label: 'Thứ trong tuần (2=T2 … 8=CN)' }, // lưu 2..8; []/[0] = không chỉ định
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
            // Trùng KH chỉ tính dòng ĐANG ACTIVE — dòng active=false (KH từng ngừng hoạt động,
            // bị gỡ khỏi tuyến bằng cờ) không được chặn việc gán lại.
            const activeLines = existing.filter((l) => l.active !== false);
            if (hasDuplicateCustomerInRoute(activeLines, args.customer, args.id)) {
                throw new Error('Điểm bán đã tồn tại trong tuyến này');
            }
            // Thêm lại KH có dòng inactive nằm lại trong tuyến → TÁI DÙNG dòng cũ (bật active),
            // tránh 2 dòng cùng KH trong 1 tuyến.
            if (!args.id) {
                const dead = existing.find((l) => l.active === false && Number(l.customer) === Number(args.customer));
                if (dead) args = Object.assign({}, args, { id: dead.id, active: true });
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
        await this.syncBtRoute(args.route);
        return result;
    }

    /**
     * Bridge (b) — đồng bộ tuyến rt.* → pilot bt_saleman_route. Rebuild toàn tuyến theo routeId:
     * (rt_route_line × CVKD phân công rt_route_assignment × ngày weekdays). Idempotent qua external_id.
     * Best-effort: lỗi → log, KHÔNG chặn thao tác chính.
     */
    async syncBtRoute(routeId) {
        if (routeId == null) return 0;
        try {
            const Assign = this.db.getModel('rt.route.assignment');
            const assigns = await Assign.search([['route', '=', routeId]], { fields: ['saleman'] });
            const salesmen = [...new Set(assigns.map((a) => a.saleman))];
            const lines = await this.search([['route', '=', routeId]]);
            // Tuyến "Không giới hạn" → chiếu mọi line thành mọi ngày (App thấy KH đúng tuyến mọi ngày).
            const route = await this.db.getModel('rt.route').first([['id', '=', routeId]]);
            const desired = projectRouteLines(lines, salesmen, routeId, route || {}); // 09/09: cùng engine effectiveLineDays
            const BtRoute = this.db.getModel('bt.saleman.route');
            await BtRoute.remove([['external_id', '=', `route:${routeId}`]]);
            for (const row of desired) {
                try { await BtRoute.write(row); } catch (e) { /* trùng unique (KH ở tuyến khác cùng ngày) → bỏ qua */ }
            }
            return desired.length;
        } catch (e) {
            // Nuốt lỗi im lặng ở đây chính là thứ khiến bảng cũ lệch mà không ai biết (bug 36A)
            // → nâng error để lọt monitoring. Vẫn không chặn thao tác chính (best-effort).
            if (this.log) this.log.error({ err: e.message, routeId }, 'sync bt_saleman_route FAILED — bảng cầu nối bt_saleman_route đang lệch');
            return 0;
        }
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
        // Bridge (b): rebuild bt_saleman_route cho các tuyến vừa bị ảnh hưởng
        const routeIds = [...new Set(rows.map((r) => r.route).filter((x) => x != null))];
        for (const rid of routeIds) await this.syncBtRoute(rid);
        return result;
    }
}

module.exports = RtRouteLine;
