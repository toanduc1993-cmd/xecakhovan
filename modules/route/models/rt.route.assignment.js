const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { customersOfSalemanCurrentOrFuture, directCustomerIdsOfSaleman } = require('../lib/route_membership');
const required = true;

/**
 * rt.route.assignment — Gán nhân viên sale (user) + ca cho tuyến. Cho phép nhiều assignment.
 * Tham chiếu `saleman` → model 'user' (bảng account) để nhất quán với rt.visit/rt.attendance/rt.track.
 */
class RtRouteAssignment extends Model {
    constructor(db) {
        super('rt_route_assignment', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            route: { datatype: DATATYPES.INTEGER, required, label: 'Tuyến', relationship: { model: 'rt.route', ondelete: 'CASCADE' } },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            shift: { datatype: DATATYPES.SHORT_STRING, label: 'Ca' },
            from_date: { datatype: DATATYPES.DATE, label: 'Từ ngày' },
            to_date: { datatype: DATATYPES.DATE, label: 'Đến ngày' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
        };
    }

    _actor() {
        return this.user ? this.user.username : 'system';
    }

    /** T-BE-5.2 — Ghi sys_log khi gán/đổi phân công (audit). */
    async write(args, options) {
        const isNew = !args.id;
        // Đổi phân công (đổi route): cần lấy route CŨ trước khi ghi để rebuild luôn tuyến cũ,
        // nếu không KH của tuyến cũ còn sót trong bt_saleman_route (today_route trả lẫn tuyến).
        let oldRoute = null;
        if (!isNew && args.id != null) {
            try { const prev = await this.first([['id', '=', args.id]], { fields: ['route'] }); oldRoute = prev ? prev.route : null; } catch (e) { oldRoute = null; }
        }
        const rec = await this._write(args, options);
        await this.db.log(
            this._actor(),
            isNew ? 'Gán nhân sự tuyến' : 'Cập nhật phân công tuyến',
            'route.assignment',
            { route: rec.route, saleman: rec.saleman, shift: rec.shift },
            rec.id
        );
        // Bridge (b): rebuild CẢ tuyến mới lẫn tuyến cũ (khi đổi route) để dọn KH tuyến cũ.
        try {
            const Line = this.db.getModel('rt.route.line');
            const newRoute = (args.route != null) ? args.route : rec.route;
            const toSync = [...new Set([newRoute, oldRoute].filter((x) => x != null))];
            for (const rid of toSync) await Line.syncBtRoute(rid);
        } catch (e) { /* best-effort */ }
        return rec;
    }

    /** Ghi sys_log khi gỡ phân công. */
    async remove(domains, options) {
        let rows = [];
        try {
            rows = await this.search(domains);
        } catch (e) {
            rows = [];
        }
        const result = await super.remove(domains, options);
        for (const r of rows) {
            await this.db.log(this._actor(), 'Gỡ phân công tuyến', 'route.assignment', { route: r.route, saleman: r.saleman }, r.id);
        }
        // Bridge (b): gỡ phân công → rebuild bt_saleman_route các tuyến ảnh hưởng
        try {
            const routeIds = [...new Set(rows.map((r) => r.route).filter((x) => x != null))];
            const Line = this.db.getModel('rt.route.line');
            for (const rid of routeIds) await Line.syncBtRoute(rid);
        } catch (e) { /* best-effort */ }
        // 75A — KH của tuyến vừa gỡ mà sale KHÔNG còn nguồn nào khác → tombstone để App dọn nhanh.
        await this._tombstone_orphans(rows);
        return result;
    }

    /**
     * 75A — Sau khi gỡ phân công (route, saleman): KH thuộc dòng active của tuyến đó mà sale không còn nguồn
     * nào khác (tuyến khác còn hiệu lực/sắp tới ∪ gán tay ∪ tự tạo — cùng helper C1 unassign dùng) → ghi
     * tombstone wh.customer kèm saleman (sync_delta.deleted.customers). Dòng tuyến KHÔNG đụng (thuộc sale khác).
     * Hết hạn theo thời gian không xử lý ở đây (scope trong delta lo). Best-effort: lỗi → log, không chặn remove.
     * Trả { saleman: [customer…] } để test/log.
     */
    async _tombstone_orphans(rows) {
        const out = {};
        const bySale = new Map();
        for (const r of rows || []) {
            if (r.saleman == null || r.route == null) continue;
            if (!bySale.has(r.saleman)) bySale.set(r.saleman, new Set());
            bySale.get(r.saleman).add(r.route);
        }
        for (const [saleman, routes] of bySale) {
            try {
                const lines = await this.db.getModel('rt.route.line').search(
                    [['route', 'IN', [...routes]], ['active', '=', true]], { fields: ['customer'], limit: 100000 });
                const candidates = [...new Set(lines.map((l) => l.customer).filter((x) => x != null))];
                if (!candidates.length) continue;
                const [inRoute, direct] = await Promise.all([
                    customersOfSalemanCurrentOrFuture(this.db, saleman),
                    directCustomerIdsOfSaleman(this.db, saleman),
                ]);
                const remaining = new Set([...inRoute, ...direct]);
                const orphans = candidates.filter((c) => !remaining.has(c));
                if (!orphans.length) continue;
                const Tomb = this.db.getModel('rt.tombstone');
                const at = new Date();
                for (const customer of orphans) await Tomb.write({ model: 'wh.customer', ref_id: customer, saleman, at });
                out[saleman] = orphans;
            } catch (e) {
                if (this.log) this.log.warn({ err: e.message, saleman, model: 'rt.route.assignment' }, 'tombstone sau gỡ phân công lỗi (bỏ qua)');
            }
        }
        return out;
    }
}

module.exports = RtRouteAssignment;
