const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
const auth = require('../auth');
const { aggregateAttendance, aggregateVisits, summarizeSales, buildVisitDetailRows, photoIdOf } = require('../lib/reports');
const { VNPOST_STOCK_CHECK_COLUMNS, buildVnpostStockCheckRows, summarizeVnpostStockCheck } = require('../lib/vnpost_stock_report');
const { notesByVisit } = require('../lib/visit_notes');

/**
 * rt.report — Model "service" báo cáo đi tuyến tại Lilog (E-BE-9, KHÔNG có bảng).
 * Thay thế báo cáo DMS ngoài (timesheets/visitsheets/summaryOrderSales/imExStock).
 * Lọc theo kỳ/sale/tuyến; số liệu dựa trên dữ liệu rt.* + sale.order.
 */
class RtReport extends Model {
    constructor(db) {
        super('rt_report', { id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' } }, db);
        this.name = 'rt.report';
    }

    async _drop() {}
    async _create_table() {}
    async sync() {}
    async init() {}

    permissions() {
        return {
            read: auth.VIEW.id,
            attendance: auth.VIEW,
            visits: auth.VIEW,
            visit_detail: auth.VIEW,
            sales: auth.VIEW,
            stock: auth.VIEW,
            vnpost_stock_check: auth.VIEW, // C3 5B
        };
    }

    /**
     * C3 5B — Báo cáo "Kiểm tồn VNPOST": 1 dòng / SKU đã kiểm; tồn hệ thống = SNAPSHOT lúc kiểm (payload).
     * filter { from, to, customer?, saleman?, only_diff?, only_uncounted?, only_manual? } → { rows, totals, columns }.
     * 3 truy vấn gộp (visit, step, ext) — không N+1.
     */
    async vnpost_stock_check(filter) {
        filter = filter || {};
        const { from, to } = this._range(filter);
        const Visit = this.db.getModel('rt.visit');
        const domains = [['checkin_at', '>=', from], ['checkin_at', '<=', to]];
        if (filter.saleman) domains.push(['saleman', '=', parseInt(filter.saleman, 10)]);
        if (filter.customer) domains.push(['customer', '=', parseInt(filter.customer, 10)]);
        const visits = await Visit.search(domains, {
            includes: ['saleman', 'customer'],
            fields: ['*', 'saleman.name', 'customer.code', 'customer.name'],
            orderBy: 'checkin_at ASC',
            limit: 5000,
        });
        if (!visits.length) return { rows: [], totals: summarizeVnpostStockCheck([]), columns: VNPOST_STOCK_CHECK_COLUMNS };
        const Step = this.db.getModel('rt.visit.step');
        const steps = await Step.search([['visit', 'IN', visits.map((v) => v.id)], ['step', '=', 'stock_check']], { limit: 20000 });
        const stepsByVisit = {};
        for (const st of steps) {
            let p = st.payload;
            if (typeof p === 'string') { try { p = JSON.parse(p); } catch (e) { p = null; } } // 1 payload hỏng không sập báo cáo
            if (p && p.kind === 'vnpost') stepsByVisit[st.visit] = p;
        }
        const custIds = [...new Set(visits.filter((v) => stepsByVisit[v.id]).map((v) => v.customer).filter((x) => x != null))];
        const extByCustomer = {};
        if (custIds.length) {
            const exts = await this.db.getModel('rt.customer.ext').search([['customer', 'IN', custIds]], { fields: ['customer', 'external_code', 'pos_type'], limit: 100000 });
            for (const e of exts) extByCustomer[e.customer] = e;
        }
        const rows = buildVnpostStockCheckRows(visits, { stepsByVisit, extByCustomer }, { only_diff: !!filter.only_diff, only_uncounted: !!filter.only_uncounted, only_manual: !!filter.only_manual });
        return { rows, totals: summarizeVnpostStockCheck(rows), columns: VNPOST_STOCK_CHECK_COLUMNS };
    }

    _range(filter) {
        filter = filter || {};
        const from = filter.from ? moment(filter.from).startOf('day').toDate() : moment().startOf('month').toDate();
        const to = filter.to ? moment(filter.to).endOf('day').toDate() : moment().endOf('day').toDate();
        return { from, to };
    }

    /** Báo cáo chấm công (thay timesheets). */
    async attendance(filter) {
        const { from, to } = this._range(filter);
        const Att = this.db.getModel('rt.attendance');
        const domains = [['check_in_at', '>=', from], ['check_in_at', '<=', to]];
        if (filter && filter.saleman) domains.push(['saleman', '=', filter.saleman]);
        const rows = await Att.search(domains, { limit: 5000 });
        return aggregateAttendance(rows);
    }

    /** Báo cáo viếng thăm (thay visitsheets). */
    async visits(filter) {
        const { from, to } = this._range(filter);
        const Visit = this.db.getModel('rt.visit');
        const domains = [['checkin_at', '>=', from], ['checkin_at', '<=', to]];
        if (filter && filter.saleman) domains.push(['saleman', '=', filter.saleman]);
        if (filter && filter.route_line) domains.push(['route_line', '=', filter.route_line]);
        const rows = await Visit.search(domains, { limit: 5000 });
        return aggregateVisits(rows);
    }

    /**
     * Báo cáo CHI TIẾT viếng thăm — 1 dòng / 1 lượt (khớp form "Báo cáo đi tuyến").
     * Nguồn rt.visit (đủ check-in/out, thời lượng, ảnh) — khác visits() (tổng hợp) và
     * export_report controller (nguồn bt_saleman_checkin, chỉ check-in).
     * filter { from, to, saleman?, route_line?, photo_base? } → mảng dòng theo VISIT_DETAIL_COLUMNS.
     */
    async visit_detail(filter) {
        filter = filter || {};
        const { from, to } = this._range(filter);
        const Visit = this.db.getModel('rt.visit');
        const domains = [['checkin_at', '>=', from], ['checkin_at', '<=', to]];
        if (filter.saleman) domains.push(['saleman', '=', filter.saleman]);
        if (filter.route_line) domains.push(['route_line', '=', filter.route_line]);
        const visits = await Visit.search(domains, {
            includes: ['saleman', 'customer'],
            fields: ['*', 'saleman.name', 'customer.code', 'customer.name', 'customer.contact_number', 'customer.address_raw'],
            orderBy: 'checkin_at ASC',
            limit: 5000,
        });
        if (!visits.length) return [];

        const visitIds = visits.map((v) => v.id);
        const custIds = [...new Set(visits.map((v) => v.customer).filter((x) => x != null))];
        const saleIds = [...new Set(visits.map((v) => v.saleman).filter((x) => x != null))];

        const [displayPhotosByVisit, groupsByCustomer, notesBy, ownersBySaleman] = await Promise.all([
            this._display_photos(visitIds),
            this._customer_groups(custIds),
            notesByVisit(this.db, visitIds), // cột 14 Ghi chú — 1 truy vấn cho cả kỳ
            this._saleman_owners(saleIds),
        ]);

        return buildVisitDetailRows(visits, {
            displayPhotosByVisit, groupsByCustomer, notesByVisit: notesBy, ownersBySaleman, photoBase: filter.photo_base,
        });
    }

    /**
     * Chủ hàng của NVKD → {salemanId: 'Chủ hàng A, Chủ hàng B'}.
     * rt_visit KHÔNG có cột chủ hàng (cũng không có trên điểm bán) — chủ hàng gắn với NGƯỜI
     * qua wh_storer_user(party) như rt.dashboard._owner_saleman_ids. 2 truy vấn gộp (user →
     * storer_user), không N+1. Soft-fail: thiếu model/lỗi → cột rỗng, không sập báo cáo.
     */
    async _saleman_owners(salemanIds) {
        const out = {};
        if (!salemanIds.length) return out;
        try {
            const User = this.db.getModel('user');
            const users = await User.search([['id', 'IN', salemanIds]], { fields: ['id', 'party_id'], limit: 100000 });
            const parties = [...new Set(users.map((u) => u.party_id).filter((x) => x != null))];
            if (!parties.length) return out;
            const StorerUser = this.db.getModel('wh.storer.user');
            const links = await StorerUser.search([['party', 'IN', parties]], {
                includes: ['storer'],
                fields: ['party', 'storer.name'],
                limit: 100000,
            });
            const namesByParty = {};
            for (const l of links) {
                const name = l.storer_name || '';
                if (!name) continue;
                const cur = namesByParty[l.party] || (namesByParty[l.party] = []);
                if (!cur.includes(name)) cur.push(name); // 1 sale có thể gán trùng ở bảng cũ
            }
            for (const u of users) {
                const names = namesByParty[u.party_id];
                if (names && names.length) out[u.id] = names.join(', ');
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.report.visit_detail chủ hàng soft-fail');
        }
        return out;
    }

    /** Gom ảnh trưng bày (rt.visit.step step=display_photo) theo visit → {visitId: [fileId..]}. */
    async _display_photos(visitIds) {
        const out = {};
        if (!visitIds.length) return out;
        const Step = this.db.getModel('rt.visit.step');
        const steps = await Step.search([['visit', 'IN', visitIds], ['step', '=', 'display_photo']], { limit: 20000 });
        for (const s of steps) {
            const ph = (Array.isArray(s.photos) ? s.photos : []).map(photoIdOf).filter(Boolean);
            out[s.visit] = (out[s.visit] || []).concat(ph);
        }
        return out;
    }

    /** Nhóm KH (sale.customer.group qua bảng member) → {customerId: 'Nhóm A, Nhóm B'}. Soft-fail. */
    async _customer_groups(custIds) {
        const out = {};
        if (!custIds.length) return out;
        try {
            const Member = this.db.getModel('sale.customer.group.member');
            const members = await Member.search([['customer', 'IN', custIds]], {
                includes: ['customer_group'],
                fields: ['*', 'customer_group.name'],
                limit: 50000,
            });
            for (const m of members) {
                const name = m.customer_group_name || '';
                if (!name) continue;
                out[m.customer] = out[m.customer] ? `${out[m.customer]}, ${name}` : name;
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.report.visit_detail nhóm KH soft-fail');
        }
        return out;
    }

    /** Tổng hợp bán hàng (thay summaryOrderSales). */
    async sales(filter) {
        const { from, to } = this._range(filter);
        try {
            const Order = this.db.getModel('sale.order');
            const domains = [
                ['created_at', '>=', from], ['created_at', '<=', to],
                ['status', '>=', Order.STATUS ? Order.STATUS.CONFIRMED : 2],
                ['status', '<>', Order.STATUS ? Order.STATUS.CANCELED : 31],
            ];
            if (filter && filter.created_by) domains.push(['created_by', '=', filter.created_by]);
            const rows = await Order.search(domains, { fields: ['created_by', 'total_cost'], limit: 10000 });
            return summarizeSales(rows);
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.report.sales soft-fail');
            return [];
        }
    }

    /**
     * Nhập xuất tồn (thay imExStockCompanyDetail) — dữ liệu thuộc warehouse core.
     * GĐ1 trả rỗng + chỉ dẫn dùng báo cáo kho hiện có; sẽ map khi tích hợp E-BE-10.
     */
    async stock() {
        return [];
    }
}

module.exports = RtReport;
