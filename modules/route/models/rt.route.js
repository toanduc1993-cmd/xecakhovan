const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { optimizeOrder } = require('../lib/tsp');
const required = true;

/**
 * rt.route — Tuyến viếng thăm (header). Tách biệt hoàn toàn với tp.route (tuyến giao hàng).
 */
class RtRoute extends Model {
    constructor(db) {
        super('rt_route', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            code: { datatype: DATATYPES.SHORT_STRING, unique: true, required, label: 'Mã tuyến' },
            name: { datatype: DATATYPES.STRING, required, label: 'Tên tuyến' },
            area: { datatype: DATATYPES.STRING, label: 'Địa bàn' },
            active: { datatype: DATATYPES.BOOLEAN, required, default: 'true', label: 'Đang dùng' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
        this._query_search_fields = ['code', 'name', 'area'];
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            copy: auth.MANAGE,
            optimize: auth.MANAGE,
        };
    }

    /**
     * #5 — Khóa mã tuyến + chống trùng:
     * - Tạo mới: kiểm trùng `code` chủ động → ném lỗi thân thiện (không để lộ lỗi unique thô Postgres).
     * - Cập nhật: KHÔNG cho đổi `code` (bỏ qua field code trong payload).
     */
    async write(args, options) {
        args = args || {};
        const isNew = !args.id;
        if (isNew) {
            const code = String(args.code || '').trim();
            if (!code) throw new Error('Thiếu mã tuyến');
            const dup = await this.first([['code', '=', code]]);
            if (dup) throw new Error(`Mã tuyến "${code}" đã tồn tại`);
            return this._write(Object.assign({}, args, { code }), options);
        }
        // Update: không cho đổi mã — loại bỏ code khỏi payload để giữ nguyên giá trị gốc.
        const { code, ...rest } = args;
        return this._write(rest, options);
    }

    /** Lấy ma trận khoảng cách Goong (tái dùng transport/lib/directions). Key từ Admin (goong.api_key). */
    async _distance_matrix(points) {
        const Setting = this.db.getModel('res.setting');
        const enabled = await Setting.readStr('goong.enabled');
        const apiKey = await Setting.readStr('goong.api_key');
        if (enabled !== 'true' || !apiKey || apiKey === '-') {
            throw new Error('Chưa bật/cấu hình Goong (goong.enabled = true + goong.api_key trong Cấu hình)');
        }
        const DirectionsService = require('../../transport/lib/directions');
        const ds = new DirectionsService(apiKey);
        return ds.getDistanceMatrix(points);
    }

    async _line_points(routeId) {
        const Line = this.db.getModel('rt.route.line');
        const Cust = this.db.getModel('wh.customer');
        const lines = await Line.search([['route', '=', routeId], ['active', '=', true]], { orderBy: 'sequence ASC' });
        const ids = [...new Set(lines.map((l) => l.customer))];
        const custs = ids.length ? await Cust.search([['id', 'IN', ids]], { includes: ['address'], fields: ['*', 'address.lat', 'address.lng'] }) : [];
        const byId = {};
        for (const c of custs) byId[c.id] = c;
        return lines.map((l) => {
            const c = byId[l.customer] || {};
            return { line: l, lat: c.address_lat ?? c.lat ?? null, lng: c.address_lng ?? c.lng ?? null };
        });
    }

    /**
     * T-BE-8.1 — eRouting: tối ưu thứ tự ghé điểm (Goong matrix + nearest-neighbor + 2-opt).
     * Cập nhật sequence; trả KPI trước/sau. Body: { route }
     */
    async optimize(arg) {
        arg = arg || {};
        const routeId = arg.route;
        const lp = await this._line_points(routeId);
        const usable = lp.filter((x) => x.lat != null && x.lng != null);
        if (usable.length < 2) {
            return { route: routeId, points: usable.length, before_distance_m: 0, after_distance_m: 0, order: usable.map((x) => x.line.id), message: 'Không đủ điểm có toạ độ để tối ưu' };
        }
        const matrix = await this._distance_matrix(usable.map((x) => ({ lat: x.lat, lng: x.lng })));
        const { order, before, after } = optimizeOrder(matrix, usable.length);

        const Line = this.db.getModel('rt.route.line');
        for (let pos = 0; pos < order.length; pos++) {
            const ln = usable[order[pos]].line;
            await Line.write({ id: ln.id, sequence: pos + 1 });
        }
        return {
            route: routeId,
            points: usable.length,
            before_distance_m: before,
            after_distance_m: after,
            order: order.map((i) => usable[i].line.id),
        };
    }

    /**
     * T-BE-5.3 — Sao chép tuyến: tạo tuyến mới (code/name mới) + nhân bản toàn bộ điểm bán.
     * Body: { id, code, name }
     */
    async copy(arg) {
        arg = arg || {};
        if (!arg.code) throw new Error('Thiếu mã tuyến mới');
        const src = await this.findById(arg.id);
        const newRoute = await this.write({
            code: arg.code,
            name: arg.name || `${src.name} (copy)`,
            area: src.area,
            active: true,
        });
        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', '=', arg.id]]);
        for (const l of lines) {
            await Line.write({
                route: newRoute.id,
                customer: l.customer,
                freq: l.freq,
                weekdays: l.weekdays,
                sequence: l.sequence,
                active: l.active,
            });
        }
        return { id: newRoute.id, lines: lines.length };
    }
}

module.exports = RtRoute;
