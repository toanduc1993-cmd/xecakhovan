const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { buildRules } = require('../lib/settings');
const { buildBootstrap, buildDelta } = require('../lib/sync');

/**
 * rt.mobile — Model "service" tổng hợp API cho App (KHÔNG có bảng thật).
 * Phơi qua POST /api/v1/rt.mobile/<method>. Mọi method lọc theo sale đang đăng nhập (this.user.id).
 * E-BE-3: sync_bootstrap, sync_delta. E-BE-4 bổ sung today_route, day_briefing, customer_360, upload...
 */
class RtMobile extends Model {
    constructor(db) {
        super('rt_mobile', { id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' } }, db);
        this.name = 'rt.mobile';
    }

    // Service model: vô hiệu hoá mọi thao tác DDL (không tạo/xoá bảng rt_mobile).
    async _drop() {}
    async _create_table() {}
    async sync() {}
    async init() {}

    permissions() {
        return {
            sync_bootstrap: auth.MOBILE,
            sync_delta: auth.MOBILE,
        };
    }

    /** Đọc quy tắc đi tuyến từ res.setting (category 'route') → object rules Contract §1.1. */
    async _rules() {
        const Setting = this.db.getModel('res.setting');
        const rows = await Setting.search([['category', '=', 'route']]);
        const raw = {};
        for (const s of rows) raw[s.id] = s._value;
        return buildRules(raw);
    }

    /** Danh sách id tuyến mà sale đang đăng nhập được phân công. */
    async _my_route_ids() {
        const Assign = this.db.getModel('rt.route.assignment');
        const rows = await Assign.search([['saleman', '=', this.user.id]]);
        return [...new Set(rows.map((r) => r.route))];
    }

    async _customers_by_ids(ids) {
        if (!ids.length) return [];
        const Cust = this.db.getModel('wh.customer');
        return Cust.search([['id', 'IN', ids]], {
            includes: ['address'],
            fields: ['*', 'address.lat', 'address.lng'],
        });
    }

    async _salable_products() {
        const Product = this.db.getModel('product');
        const rows = await Product.search([['salable', '=', true]], {
            fields: ['id', 'code', 'name', 'list_price'],
        });
        if (!rows.length) return [];
        const Units = this.db.getModel('product.units');
        const ids = rows.map((r) => r.id);
        const unitRows = await Units.search([['product', 'IN', ids]]);
        const byProduct = {};
        for (const u of unitRows) {
            (byProduct[u.product] = byProduct[u.product] || []).push({ unit: u.unit, barcode: u.barcode });
        }
        return rows.map((r) => Object.assign({}, r, { units: byProduct[r.id] || [] }));
    }

    async _active_surveys(sinceToken) {
        const Survey = this.db.getModel('rt.survey');
        const domains = [['active', '=', true]];
        if (sinceToken) domains.push(['updated_at', '>', sinceToken]);
        return Survey.search(domains);
    }

    /**
     * §1.1 — Tải gói dữ liệu đầy đủ lần đầu (sau đăng nhập). Chỉ tuyến/điểm thuộc sale hiện tại.
     */
    async sync_bootstrap(arg) {
        const serverTime = new Date().toISOString();
        const rules = await this._rules();
        const routeIds = await this._my_route_ids();
        if (!routeIds.length) {
            return buildBootstrap({ serverTime, rules, routes: [], route_lines: [], customers: [], products: [], surveys: [] });
        }
        const Route = this.db.getModel('rt.route');
        const Line = this.db.getModel('rt.route.line');
        const routes = await Route.search([['id', 'IN', routeIds], ['active', '=', true]]);
        const route_lines = await Line.search([['route', 'IN', routeIds], ['active', '=', true]], { orderBy: 'sequence ASC' });
        const customerIds = [...new Set(route_lines.map((l) => l.customer))];
        const customers = await this._customers_by_ids(customerIds);
        const products = await this._salable_products();
        const surveys = await this._active_surveys();
        return buildBootstrap({ serverTime, rules, routes, route_lines, customers, products, surveys });
    }

    /**
     * §1.2 — Thay đổi kể từ sync_token: changed + deleted (tombstone) + approvals.
     */
    async sync_delta(arg) {
        arg = arg || {};
        const sinceToken = arg.sync_token;
        const serverTime = new Date().toISOString();
        const routeIds = await this._my_route_ids();
        const changed = { routes: [], route_lines: [], customers: [], products: [], surveys: [], rules: await this._rules() };
        let tombstones = [];

        if (routeIds.length) {
            const Route = this.db.getModel('rt.route');
            const Line = this.db.getModel('rt.route.line');
            const Tomb = this.db.getModel('rt.tombstone');
            const sinceLine = sinceToken ? [['updated_at', '>', sinceToken]] : [];
            changed.routes = await Route.search([['id', 'IN', routeIds], ...routeBound(sinceToken)]);
            changed.route_lines = await Line.search([['route', 'IN', routeIds], ...sinceLine]);
            const customerIds = [...new Set(changed.route_lines.map((l) => l.customer))];
            changed.customers = await this._customers_by_ids(customerIds);
            const tombDomains = [['model', '=', 'rt.route.line'], ['route', 'IN', routeIds]];
            if (sinceToken) tombDomains.push(['at', '>', sinceToken]);
            tombstones = await Tomb.search(tombDomains);
        }
        changed.surveys = await this._active_surveys(sinceToken);
        const approvals = await this._approvals(sinceToken);

        return buildDelta({ serverTime, sinceToken, changed, tombstones, approvals });
    }

    /** Trạng thái duyệt offroute / customer_draft của sale (Contract §1.2.approvals). */
    async _approvals(sinceToken) {
        const out = [];
        const Off = this.db.getModel('rt.offroute');
        const offDomains = [['saleman', '=', this.user.id]];
        if (sinceToken) offDomains.push(['updated_at', '>', sinceToken]);
        for (const o of await Off.search(offDomains)) {
            out.push({ kind: 'offroute', ref_id: o.id, status: o.status });
        }
        const Draft = this.db.getModel('rt.customer.draft');
        const draftDomains = [['saleman', '=', this.user.id]];
        if (sinceToken) draftDomains.push(['updated_at', '>', sinceToken]);
        for (const d of await Draft.search(draftDomains)) {
            const item = { kind: 'customer_draft', ref_id: d.id, status: d.status };
            if (d.meta && d.meta.reject_reason) item.reason = d.meta.reject_reason;
            out.push(item);
        }
        return out;
    }
}

/** route header dùng updated_at để lọc delta. */
function routeBound(sinceToken) {
    return sinceToken ? [['updated_at', '>', sinceToken]] : [];
}

module.exports = RtMobile;
