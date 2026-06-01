const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
const auth = require('../auth');
const { aggregateAttendance, aggregateVisits, summarizeSales } = require('../lib/reports');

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
            sales: auth.VIEW,
            stock: auth.VIEW,
        };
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
