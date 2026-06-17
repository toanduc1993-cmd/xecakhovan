const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { buildPointRows } = require('../lib/points');
const required = true;

/**
 * rt.customer.ext — Hồ sơ điểm bán mở rộng (1-1 với wh.customer) cho màn "Quản lý điểm bán" DMS.
 * Giữ các trường KHÔNG có trên wh.customer (theo khach_hang.xlsx): loại KH, trạng thái,
 * địa chỉ giao hàng, khu vực, người liên hệ, chức vụ. Tách riêng để không đụng model dùng chung.
 * Các trường còn lại của màn lấy từ wh.customer/res.address/sale.customer.group/rt.route (method points).
 */
class RtCustomerExt extends Model {
    constructor(db) {
        super('rt_customer_ext', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            customer: { datatype: DATATYPES.INTEGER, required, unique: true, label: 'Điểm bán', relationship: { model: 'wh.customer', ondelete: 'CASCADE' } },
            customer_type: { datatype: DATATYPES.SHORT_STRING, label: 'Loại KH' },
            status: { datatype: DATATYPES.SHORT_STRING, required, default: "'active'", label: 'Trạng thái' },
            delivery_address: { datatype: DATATYPES.STRING_LONG, label: 'Địa chỉ giao hàng' },
            area: { datatype: DATATYPES.SHORT_STRING, label: 'Khu vực' },
            contact_name: { datatype: DATATYPES.STRING, label: 'Người liên hệ' },
            contact_title: { datatype: DATATYPES.SHORT_STRING, label: 'Chức vụ' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            save: auth.MANAGE,
            points: auth.VIEW,
        };
    }

    /** Upsert hồ sơ ext theo customer (1-1). Dùng cho form sửa của màn điểm bán. */
    async save(arg) {
        arg = arg || {};
        if (!arg.customer) throw new Error('Thiếu điểm bán');
        const existing = await this.first([['customer', '=', arg.customer]]);
        const data = {
            customer: arg.customer,
            customer_type: arg.customer_type == null ? null : arg.customer_type,
            status: arg.status || 'active',
            delivery_address: arg.delivery_address == null ? null : arg.delivery_address,
            area: arg.area == null ? null : arg.area,
            contact_name: arg.contact_name == null ? null : arg.contact_name,
            contact_title: arg.contact_title == null ? null : arg.contact_title,
        };
        if (existing) data.id = existing.id;
        const rec = await this.write(data);
        return { id: rec.id, customer: arg.customer };
    }

    /**
     * Danh sách điểm bán (màn "Quản lý điểm bán") — phân trang + ghép 16 cột từ:
     * wh.customer + res.address + sale.customer.group + rt.route (qua rt.route.line) + rt_customer_ext.
     * arg { q?, limit?, offset? } → { rows, total, limit, offset }.
     */
    async points(arg) {
        arg = arg || {};
        const limit = Math.min(parseInt(arg.limit, 10) || 50, 200);
        const offset = parseInt(arg.offset, 10) || 0;
        const Cust = this.db.getModel('wh.customer');

        const domains = [];
        if (arg.q && String(arg.q).trim()) {
            const q = `%${String(arg.q).trim()}%`;
            domains.push('|', ['code', 'ILIKE', q], ['name', 'ILIKE', q]);
        }
        // #6 — lọc theo tình trạng gán tuyến (all|assigned|unassigned) ở mức truy vấn (trước phân trang).
        const routeStatus = (arg.route_status === 'assigned' || arg.route_status === 'unassigned') ? arg.route_status : 'all';
        if (routeStatus !== 'all') {
            const assignedIds = await this._assigned_customer_ids();
            if (routeStatus === 'assigned') {
                if (!assignedIds.length) return { rows: [], total: 0, limit, offset }; // chưa KH nào gán tuyến
                domains.push(['id', 'IN', assignedIds]);
            } else if (assignedIds.length) {
                domains.push('!', ['id', 'IN', assignedIds]); // unassigned = NOT IN (ORM không có 'NOT IN' → dùng '!')
            }
        }
        const opts = {
            includes: ['address'],
            // #11 — thêm lat/lng (res.address) cho cột "Định vị".
            fields: ['*', 'address.ward', 'address.district', 'address.province', 'address.line1', 'address.lat', 'address.lng'],
            orderBy: 'code ASC', limit, offset,
        };
        const [customers, total] = await Promise.all([
            Cust.search(domains, opts),
            Cust.count(domains),
        ]);
        if (!customers.length) return { rows: [], total: 0, limit, offset };

        const custIds = customers.map((c) => c.id);
        const [extByCustomer, groupsByCustomer, routesByCustomer, lastVisitByCustomer] = await Promise.all([
            this._ext_by_customer(custIds),
            this._customer_groups(custIds),
            this._routes_by_customer(custIds),
            this._last_visit_by_customer(custIds),
        ]);
        const rows = buildPointRows(customers, { extByCustomer, groupsByCustomer, routesByCustomer, lastVisitByCustomer });
        return { rows, total, limit, offset };
    }

    /**
     * #11 — {customerId: checkin_at} lần check-in gần nhất mỗi KH (MAX) từ bt_saleman_checkin.
     * Đọc theo lô custIds, order DESC rồi giữ bản ghi đầu mỗi KH. Soft-fail (cross-module).
     */
    async _last_visit_by_customer(custIds) {
        const out = {};
        if (!custIds.length) return out;
        try {
            const Checkin = this.db.getModel('bt.saleman.checkin');
            const rows = await Checkin.search([['customer_id', 'IN', custIds]], {
                fields: ['customer_id', 'checkin_at'], orderBy: 'checkin_at DESC', limit: 100000,
            });
            for (const r of rows) {
                if (r.customer_id == null || r.checkin_at == null) continue;
                if (!(r.customer_id in out)) out[r.customer_id] = r.checkin_at; // bản ghi đầu = mới nhất (đã order DESC)
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.points lần thăm gần nhất soft-fail');
        }
        return out;
    }

    /**
     * #6 — Tập DISTINCT customer có ít nhất 1 bản ghi trong rt.route.line (= đã gán tuyến).
     * Số phần tử bị chặn bởi số điểm bán (không phải số dòng). Với dữ liệu RẤT lớn, có thể thay
     * bằng IN_SUBQUERY (NOT EXISTS) để khỏi tải mảng id — hiện đủ cho quy mô pilot.
     */
    async _assigned_customer_ids() {
        const Line = this.db.getModel('rt.route.line');
        const rows = await Line.search([], { fields: ['customer'], limit: 100000 });
        return [...new Set(rows.map((l) => l.customer).filter((x) => x != null))];
    }

    /** {customerId: ext record} cho trang hiện tại. */
    async _ext_by_customer(custIds) {
        const out = {};
        if (!custIds.length) return out;
        const rows = await this.search([['customer', 'IN', custIds]], { limit: 100000 });
        for (const r of rows) out[r.customer] = r;
        return out;
    }

    /** {customerId: 'Nhóm A, Nhóm B'} qua sale.customer.group. Soft-fail. */
    async _customer_groups(custIds) {
        const out = {};
        if (!custIds.length) return out;
        try {
            const Member = this.db.getModel('sale.customer.group.member');
            const members = await Member.search([['customer', 'IN', custIds]], {
                includes: ['customer_group'], fields: ['*', 'customer_group.name'], limit: 100000,
            });
            for (const m of members) {
                const name = m.customer_group_name || '';
                if (!name) continue;
                out[m.customer] = out[m.customer] ? `${out[m.customer]}, ${name}` : name;
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.points nhóm KH soft-fail');
        }
        return out;
    }

    /** {customerId: 'TUYEN1, TUYEN2'} mã tuyến DMS (rt.route) qua rt.route.line. Soft-fail. */
    async _routes_by_customer(custIds) {
        const out = {};
        if (!custIds.length) return out;
        try {
            const Line = this.db.getModel('rt.route.line');
            const lines = await Line.search([['customer', 'IN', custIds]], {
                includes: ['route'], fields: ['*', 'route.code'], limit: 100000,
            });
            for (const l of lines) {
                const code = l.route_code || '';
                if (!code) continue;
                const cur = out[l.customer] ? out[l.customer].split(', ') : [];
                if (!cur.includes(code)) { cur.push(code); out[l.customer] = cur.join(', '); }
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.points mã tuyến soft-fail');
        }
        return out;
    }
}

module.exports = RtCustomerExt;
