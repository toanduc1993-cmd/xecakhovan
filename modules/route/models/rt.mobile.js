const core = require('template-core');
const { DATATYPES, Model } = core.models;
const moment = require('moment');
const auth = require('../auth');
const { buildRules } = require('../lib/settings');
const { buildBootstrap, buildDelta } = require('../lib/sync');
const { scheduledLines, shapeTodayPoint, applyEffectiveWeekdays } = require('../lib/schedule');
const { pathDistanceMeters, haversineMeters } = require('../lib/geo');
const { customerCoords } = require('../lib/points');
const { parseSegments, segmentOfCustomer } = require('../../btnet/lib/segments');
const { isCustomerInSalemanScope } = require('../lib/route_membership');
const { comboAvailable, explodeToBaseItems } = require('../../sale/lib/combo_stock');
const { directCustomerIdsOfSaleman, unionCustomerIdsOfSaleman, scopeOfSaleman, _effective } = require('../lib/route_membership');
const { isAllowedMime, normalizeContext, buildFileId, MAX_EDGE } = require('../lib/upload');
const { getProvider } = require('../../product/lib/image_storage');
const Jimp = require('jimp');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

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
            today_route: auth.MOBILE,
            day_briefing: auth.MOBILE,
            customer_360: auth.MOBILE,
            upload: auth.MOBILE,
            daily_kpi: auth.MOBILE,
            customer_draft_create: auth.MOBILE,
            customer_request_edit: auth.MOBILE,
            products_stock: auth.MOBILE,
            update_customer_coords: auth.MOBILE,
            vnpost_stock: auth.MOBILE, // C3 — tồn VNPOST gọi theo nhu cầu (proxy btcom26, đệm 5')
            vnpost_products: auth.MOBILE, // 73A — tra danh mục SKU btcom26 (đệm 6h) để thêm dòng kiểm tồn ngoài danh sách
        };
    }

    /**
     * 73A — Tra danh mục SKU btcom26: { q (≥2 ký tự), limit (mặc định 20, ≤50) }
     * → { ok:true, warming?, as_of, items:[{sku, name, unit, unit_box, items_per_box, barcode, category_l3}] }
     *   | { ok:false, reason, message }. Danh mục đệm bộ nhớ 6h (lib/vnpost_catalog); lần đầu nạp nền → warming.
     */
    async vnpost_products(arg) {
        arg = arg || {};
        const { searchProducts } = require('../lib/vnpost_catalog');
        const { getBtcom26Provider } = require('../lib/vnpost_stock_live');
        const q = String(arg.q == null ? '' : arg.q);
        let provider;
        try {
            provider = await getBtcom26Provider(this.db);
        } catch (e) {
            return { ok: false, reason: 'upstream_auth', message: e.message, items: [] };
        }
        const r = await searchProducts(provider, { q, limit: arg.limit }, { log: this.log });
        if (this.log) this.log.info({ saleman: this.user && this.user.id, q: q.slice(0, 40), n: r.items.length, warming: !!r.warming, ok: r.ok }, 'rt.mobile.vnpost_products');
        return r;
    }

    /**
     * C3 (thiết kế lại) — Tồn kho VNPOST GỌI THEO NHU CẦU cho App: { customers: [id…] (≤200), force? }
     * → { server_time, results: [{ customer, ok, as_of, cached, items[] } | { customer, ok:false, reason }] }.
     * Chỉ KH TRONG PHẠM VI sale (hợp 3 nguồn C1); ngoài phạm vi → reason 'out_of_scope'. Không lưu tồn,
     * không đụng sync_bootstrap/sync_delta (App tự đệm trên máy: đầu ngày kéo điểm VNPOST của tuyến hôm nay,
     * mở bước Kiểm tồn có mạng thì làm tươi với force). Lỗi btcom26 trả cấu trúc, không ném.
     */
    async vnpost_stock(arg) {
        arg = arg || {};
        const { fetchStockFor, getBtcom26Provider, summarize } = require('../lib/vnpost_stock_live');
        const ids = [...new Set((Array.isArray(arg.customers) ? arg.customers : [arg.customers]).map((x) => parseInt(x, 10)).filter((x) => x > 0))];
        if (!ids.length) throw new Error('Thiếu danh sách điểm bán (customers)');
        if (ids.length > 200) throw new Error('Tối đa 200 điểm bán mỗi lần — gọi nhiều lần nếu hơn');
        const scope = new Set(await this._safe(() => unionCustomerIdsOfSaleman(this.db, this.user.id), []));
        const inScope = ids.filter((id) => scope.has(id));
        const out = ids.filter((id) => !scope.has(id)).map((customer) => ({ customer, ok: false, reason: 'out_of_scope', message: 'Điểm bán không thuộc phạm vi của bạn' }));
        let r = { server_time: new Date().toISOString(), results: [], stats: { requested: 0, cached: 0, fetched: 0 } };
        if (inScope.length) {
            let provider;
            try {
                provider = await getBtcom26Provider(this.db);
            } catch (e) {
                // Chưa cấu hình provider → mọi KH trong phạm vi trả upstream_auth kèm message (App hiện rõ, không vỡ).
                return { server_time: r.server_time, results: out.concat(inScope.map((customer) => ({ customer, ok: false, reason: 'upstream_auth', message: e.message }))) };
            }
            r = await fetchStockFor(this.db, provider, inScope, { force: !!arg.force });
        }
        if (this.log) this.log.info(Object.assign({ saleman: this.user && this.user.id, out_of_scope: out.length, force: !!arg.force }, summarize(r)), 'rt.mobile.vnpost_stock');
        return { server_time: r.server_time, results: out.concat(r.results) };
    }

    /**
     * §31B — Sale cập nhật TOẠ ĐỘ điểm bán tại chỗ (ghi thẳng + guard chặt, KHÔNG qua duyệt —
     * GPS là dữ kiện khách quan, ASM không thẩm định được). Ghi vào rt_customer_ext (per-KH),
     * TUYỆT ĐỐI không đụng res_address dùng chung.
     * Body: { customer, lat, lng, accuracy_m, is_mock?, confirm?, client_uuid,
     *         visit_client_uuid? } — visit_client_uuid = client_uuid phiên viếng thăm đang mở
     *         (App offline-first): server chưa thấy check-in nhưng CÓ nó → trả
     *         reason 'checkin_not_synced' thay vì 'not_checked_in' (thông báo sai sự thật).
     * Guard theo thứ tự: (1) KH thuộc tuyến của sale; (2) đã check-in tại chính KH hôm nay;
     * (3) accuracy ≤ route.coords_max_accuracy_m (mặc định 50m); (4) chặn mock location;
     * (5) lệch > route.coords_warn_distance_m (mặc định 5km) so với toạ độ cũ mà chưa confirm
     *     → { ok:false, need_confirm:true, distance_from_old_m }, KHÔNG ghi.
     * Idempotent theo client_uuid (App outbox offline gửi lại không ghi 2 lần).
     */
    async update_customer_coords(arg) {
        arg = arg || {};
        if (!arg.client_uuid) throw new Error('Thiếu client_uuid');
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu khách hàng');
        const lat = Number(arg.lat), lng = Number(arg.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
            throw new Error('Thiếu toạ độ GPS hợp lệ');
        }

        const Ext = this.db.getModel('rt.customer.ext');
        const existed = await Ext.first([['customer', '=', customer]]);
        // Idempotent: lần cập nhật này đã ghi rồi (App gửi lại từ outbox) → trả kết quả cũ.
        if (existed && existed.coords_client_uuid === arg.client_uuid) {
            return { ok: true, lat: existed.lat, lng: existed.lng, distance_from_old_m: 0, idempotent: true };
        }

        // (1) KH thuộc tuyến của sale — đọc NGUỒN SỰ THẬT rt.* (bt_saleman_route là bảng cũ,
        // cầu nối best-effort hay lệch → chặn oan dù App thấy KH trong tuyến).
        const inRoute = await isCustomerInSalemanScope(this.db, this.user.id, customer);
        if (!inRoute) throw new Error('Khách hàng không thuộc tuyến của bạn');

        // (2) Chứng minh CÓ MẶT: đã check-in tại chính KH này trong CỬA SỔ N GIỜ gần nhất
        // (mặc định 12h, setting route.coords_checkin_window_h) — nhận CẢ 2 luồng: rt.visit
        // (DMS §4.1, chưa huỷ) HOẶC bt_saleman_checkin (pilot R-BE-1 — không tạo rt.visit).
        // KHÔNG dùng "hôm nay" (startOf('day') = 00:00 UTC = 07:00 VN → check-in trước 7h sáng
        // bị rơi ra ngoài → chặn oan). Cửa sổ giờ miễn nhiễm múi giờ.
        const Setting = this.db.getModel('res.setting');
        const windowH = await Setting.readInt('route.coords_checkin_window_h', 12);
        const since = moment().subtract(windowH, 'hours').toDate();
        const Visit = this.db.getModel('rt.visit');
        const visit = await Visit.first([
            ['saleman', '=', this.user.id], ['customer', '=', customer],
            ['status', '<>', 9], ['checkin_at', '>=', since],
        ]);
        let checkedIn = !!visit;
        if (!checkedIn) {
            try {
                const BtCheckin = this.db.getModel('bt.saleman.checkin');
                const ck = await BtCheckin.first([
                    ['saleman_id', '=', this.user.id], ['customer_id', '=', customer],
                    ['checkin_at', '>=', since],
                ]);
                checkedIn = !!ck;
            } catch (e) { /* thiếu model pilot → chỉ dựa rt.visit */ }
        }
        if (!checkedIn) {
            // App offline-first: check-in nằm trong OUTBOX chưa đồng bộ → server chưa biết.
            // Trả reason PHÂN BIỆT ĐƯỢC — không nói "cần check-in" (sai sự thật, sale hoang mang).
            if (arg.visit_client_uuid) {
                return { ok: false, reason: 'checkin_not_synced', message: 'Check-in chưa đồng bộ lên máy chủ — vui lòng thử lại sau vài giây' };
            }
            return { ok: false, reason: 'not_checked_in', message: 'Cần check-in tại điểm bán trước khi cập nhật toạ độ' };
        }

        // (3) Độ chính xác GPS — ngưỡng admin chỉnh được qua setting.
        const maxAcc = await Setting.readInt('route.coords_max_accuracy_m', 50);
        const acc = Number(arg.accuracy_m);
        if (!Number.isFinite(acc) || acc <= 0 || acc > maxAcc) {
            const shown = Number.isFinite(acc) && acc > 0 ? Math.round(acc) : '?';
            throw new Error(`GPS chưa đủ chính xác (±${shown}m, cần ≤ ${maxAcc}m) — đứng yên vài giây rồi thử lại`);
        }

        // (4) Chặn vị trí giả lập.
        if (arg.is_mock === true) throw new Error('Vị trí giả lập (mock location) — không được phép cập nhật toạ độ');

        // (5) Lệch lớn so với toạ độ hiện tại (ext ưu tiên, fallback res_address) → cần confirm.
        const Cust = this.db.getModel('wh.customer');
        const custRows = await Cust.search([['id', '=', customer]], { includes: ['address'], fields: ['*', 'address.lat', 'address.lng'] });
        const old = customerCoords(custRows[0], existed);
        let distance = null;
        if (old.lat != null && old.lng != null) {
            distance = Math.round(haversineMeters(old.lat, old.lng, lat, lng));
            const warnM = await Setting.readInt('route.coords_warn_distance_m', 5000);
            if (distance > warnM && arg.confirm !== true) {
                return { ok: false, need_confirm: true, distance_from_old_m: distance };
            }
        }

        // Qua CỔNG upsert chung (PHẦN B): KH chưa có dòng ext → INSERT tự bù status;
        // KH inactive → UPDATE không đụng status (không hồi sinh).
        await Ext.upsert_by_customer(customer, {
            lat, lng,
            coords_accuracy_m: acc,
            coords_updated_at: new Date(),
            coords_updated_by: this.user.id,
            coords_source: 'sale_gps',
            coords_client_uuid: arg.client_uuid,
            coords_untrusted: false, // đã có toạ độ thật tại chỗ → bỏ cờ "không đáng tin"
        });
        // sys_log CŨ → MỚI (write auto-audit chỉ có giá trị mới) — tra ngược khi nghi ngờ.
        try {
            const SysLog = this.db.getModel('sys.log');
            await SysLog.write({
                username: this.user.username || String(this.user.id),
                category: 'rt.customer.ext',
                action: 'cập nhật toạ độ (sale GPS)',
                objectid: customer,
                info: {
                    old: { lat: old.lat, lng: old.lng },
                    new: { lat, lng },
                    accuracy_m: acc, source: 'sale_gps', distance_from_old_m: distance,
                },
            });
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'update_customer_coords sys_log soft-fail');
        }
        return { ok: true, lat, lng, distance_from_old_m: distance };
    }

    /**
     * §5.2 — Phát triển KH mới (chờ duyệt). Idempotent theo client_uuid.
     * Body: { client_uuid, name, contact_number, address_text, lat, lng,
     *         signboard_photo_id, license_photo_id, license_data }
     */
    async customer_draft_create(arg) {
        arg = arg || {};
        if (!arg.client_uuid) throw new Error('Thiếu client_uuid');
        const Draft = this.db.getModel('rt.customer.draft');
        const existed = await Draft.first([['client_uuid', '=', arg.client_uuid]]);
        if (existed) return { id: existed.id, status: existed.status };
        const rec = await Draft.write({
            client_uuid: arg.client_uuid,
            saleman: this.user.id,
            name: arg.name,
            contact_number: arg.contact_number,
            address_text: arg.address_text,
            lat: arg.lat,
            lng: arg.lng,
            signboard_photo: arg.signboard_photo_id,
            license_photo: arg.license_photo_id,
            license_data: arg.license_data || {},
            status: 0,
        });
        return { id: rec.id, status: 0 };
    }

    /**
     * §5.3 — Yêu cầu sửa thông tin KH (chờ duyệt). Lưu dưới dạng draft với license_data.edit_for.
     * Body: { customer, changes, client_uuid }
     */
    async customer_request_edit(arg) {
        arg = arg || {};
        if (!arg.client_uuid) throw new Error('Thiếu client_uuid');
        if (!arg.customer) throw new Error('Thiếu khách hàng');
        const Draft = this.db.getModel('rt.customer.draft');
        const existed = await Draft.first([['client_uuid', '=', arg.client_uuid]]);
        if (existed) return { id: existed.id, status: existed.status };
        // BE-1 — phạm vi: chỉ được yêu cầu sửa KH thuộc tuyến của chính sale.
        // Đọc rt.* (nguồn sự thật): trước đây đọc bt_saleman_route (cũ, lệch) → BE ném lỗi dù App
        // thấy KH trong tuyến → draft không được tạo → HÀNG ĐỢI DUYỆT RỖNG (bug 36A).
        const inRoute = await isCustomerInSalemanScope(this.db, this.user.id, arg.customer);
        if (!inRoute) throw new Error('Khách hàng không thuộc tuyến của bạn');
        // BẮT BUỘC (gói gộp C) — chặn NGAY lúc sale gửi (không chờ approve — quá muộn, khó hiểu).
        // Kiểm GIÁ TRỊ HIỆU LỰC SAU KHI ÁP changes: KH đã đủ 2 trường mà changes không đụng → hợp lệ.
        {
            const changes = arg.changes || {};
            // Địa chỉ: App gửi `ward_id` (+ `address_raw` = số nhà/đường); BE dựng res_address
            // lúc DUYỆT. Kiểm xã tồn tại NGAY để sale biết liền — để tới lúc duyệt mới vỡ là
            // quá muộn (yêu cầu đã nằm trong hàng đợi, người duyệt không sửa được).
            if (changes.ward_id != null && changes.ward_id !== '') {
                const wardId = parseInt(changes.ward_id, 10);
                const Entity = this.db.getModel('res.address.entity');
                const ward = wardId ? await Entity.findById(wardId) : null;
                if (!ward) throw new Error('Phường/Xã không hợp lệ');
            }
            const Ext = this.db.getModel('rt.customer.ext');
            const ext = await Ext.first([['customer', '=', arg.customer]]);
            const effContact = Object.prototype.hasOwnProperty.call(changes, 'contact_name')
                ? changes.contact_name
                : (ext && ext.contact_name);
            if (!effContact || !String(effContact).trim()) throw new Error('Vui lòng nhập Chủ cửa hàng');
            const effSegment = changes.segment || await Ext._customer_segment(arg.customer);
            if (!effSegment) throw new Error('Vui lòng chọn Nhóm KH (N1–N4)');
        }
        const rec = await Draft.write({
            client_uuid: arg.client_uuid,
            saleman: this.user.id,
            name: `(Sửa KH #${arg.customer})`,
            license_data: { edit_for: arg.customer, changes: arg.changes || {} },
            status: 0,
        });
        return { id: rec.id, status: 0 };
    }

    /**
     * §10.2 + 62A — KPI cá nhân: 1 ngày (mặc định, hành vi cũ giữ nguyên) hoặc LŨY KẾ theo kỳ.
     * Body: { date?, from?, to?, mode? } — mode 'day' (mặc định/chỉ có date) | 'range' | 'month'
     * ('month' = App gửi from=đầu tháng, to=cuối tháng; xử lý y hệt 'range').
     *
     * ⚠️ Nguyên tắc kỳ: các chỉ số distinct (visited_customers, customers_ordered,
     * orders_from_visited, độ phủ) tính MỘT LẦN trên TOÀN kỳ — TUYỆT ĐỐI không tính
     * từng ngày rồi cộng lại (distinct cộng kiểu đó phồng lên sai).
     */
    async daily_kpi(arg) {
        arg = arg || {};
        const { mode, from, to } = this._kpi_period(arg);
        const date = from; // chế độ ngày: from = to = date
        const mFrom = moment(from);
        const mTo = moment(to);
        const start = mFrom.clone().startOf('day').toDate();
        const end = mTo.clone().endOf('day').toDate();

        // Doanh số + số đơn (đơn của sale trong kỳ, đã xác nhận trở lên) — CỘNG thẳng cả kỳ
        const orderAgg = await this._safe(async () => {
            const Order = this.db.getModel('sale.order');
            const domains = [
                ['created_by', '=', this.user.username],
                ['created_at', '>=', start],
                ['created_at', '<=', end],
                ['status', '>=', Order.STATUS ? Order.STATUS.CONFIRMED : 2],
                ['status', '<>', Order.STATUS ? Order.STATUS.CANCELED : 31],
            ];
            const rs = await Order.search(domains, {
                fields: [
                    { col: 'total_cost', func: 'SUM', as: 'revenue' },
                    { col: 'id', func: 'COUNT', as: 'orders' },
                ],
                orderBy: [],
            });
            return { revenue: Number(rs[0] && rs[0].revenue) || 0, orders: parseInt(rs[0] && rs[0].orders) || 0 };
        }, { revenue: 0, orders: 0 });

        // Số phiên thăm hoàn tất trong kỳ (viếng thăm = CHECK-OUT, nhất quán coverage)
        const Visit = this.db.getModel('rt.visit');
        const doneVisits = await Visit.search([['saleman', '=', this.user.id], ['status', '=', 2], ['checkin_at', '>=', start], ['checkin_at', '<=', end]]);
        const visits = doneVisits.length; // số PHIÊN check-out — màn khác dùng, GIỮ NGUYÊN nghĩa

        // 62A-A — KH DISTINCT đã check-out: mẫu số 2 chỉ số hiệu quả (1 KH thăm 2 lần = 1 KH,
        // KHÔNG dùng `visits` số phiên làm mẫu số). Kỳ: distinct trên TOÀN kỳ, không lặp ngày.
        const visitedIds = [...new Set(doneVisits.map((v) => v.customer).filter((c) => c != null))];
        const visited_customers = visitedIds.length;

        // Độ phủ — ngày: số phiên / điểm lịch hôm đó (GIỮ NGUYÊN công thức cũ 100%).
        // 62A-B — kỳ: KH distinct đã ghé / UNION KH lịch tuyến MỌI ngày trong kỳ (phương án b).
        let coverage_pct = 0;
        let scheduledUnionSize = 0;
        if (mode === 'day') {
            const today = await this._safe(async () => this.today_route({ date }), { points: [] });
            const scheduled = today.points.length;
            coverage_pct = scheduled > 0 ? Math.round((visits / scheduled) * 100) : 0;
        } else {
            const union = await this._safe(async () => this._scheduled_union_customers(mFrom, mTo), new Set());
            scheduledUnionSize = union.size;
            coverage_pct = scheduledUnionSize > 0 ? Math.round((visited_customers / scheduledUnionSize) * 100) : 0;
        }
        // 62A-A — CHỈ đếm đơn của KH ĐÃ THĂM (đơn của KH ngoài tập check-out KHÔNG tính
        // → tỷ lệ đậu đơn luôn ≤ 100%). Điều kiện đơn "phát sinh" GIỐNG orders/revenue ở trên.
        const hitAgg = await this._safe(async () => {
            if (!visitedIds.length) return { customers_ordered: 0, orders_from_visited: 0 };
            const Order = this.db.getModel('sale.order');
            const rs = await Order.search([
                ['created_by', '=', this.user.username],
                ['customer', 'IN', visitedIds],
                ['created_at', '>=', start],
                ['created_at', '<=', end],
                ['status', '>=', Order.STATUS ? Order.STATUS.CONFIRMED : 2],
                ['status', '<>', Order.STATUS ? Order.STATUS.CANCELED : 31],
            ], {
                fields: [
                    { col: 'customer', func: 'count_distinct', as: 'customers_ordered' },
                    { col: 'id', func: 'COUNT', as: 'orders_from_visited' },
                ],
                orderBy: [],
            });
            return {
                customers_ordered: parseInt(rs[0] && rs[0].customers_ordered) || 0,
                orders_from_visited: parseInt(rs[0] && rs[0].orders_from_visited) || 0,
            };
        }, { customers_ordered: 0, orders_from_visited: 0 });
        const order_hit_rate_pct = visited_customers > 0
            ? Math.min(100, Math.round((hitAgg.customers_ordered / visited_customers) * 100)) : 0;
        const orders_per_visit = visited_customers > 0
            ? Math.round((hitAgg.orders_from_visited / visited_customers) * 100) / 100 : 0;

        // Quãng đường thực tế từ track GPS
        const track_distance_m = await this._safe(async () => {
            const Track = this.db.getModel('rt.track');
            const pts = await Track.search([['saleman', '=', this.user.id], ['at', '>=', start], ['at', '<=', end]], { orderBy: 'at ASC' });
            return pathDistanceMeters(pts);
        }, 0);

        // Target — ngày: giữ nguyên _kpi_target. 62A-B — kỳ: target giao kỳ CHIA THEO TỶ LỆ
        // NGÀY (amount × overlap/target_days, cộng mọi target giao); visits = union lịch kỳ.
        let target;
        if (mode === 'day') {
            const t = await this._kpi_target(date);
            target = { revenue: t.revenue, visits: t.visits };
        } else {
            target = {
                revenue: await this._safe(async () => this._target_prorata(mFrom, mTo), 0),
                visits: scheduledUnionSize,
            };
        }

        return {
            revenue: orderAgg.revenue,
            visits,
            orders: orderAgg.orders,
            coverage_pct,
            target,
            track_distance_m,
            // 62A-A — hiệu quả viếng thăm (chỉ ổn định cuối ngày/kỳ vì viếng thăm = CHECK-OUT)
            visited_customers,
            customers_ordered: hitAgg.customers_ordered,
            orders_from_visited: hitAgg.orders_from_visited,
            order_hit_rate_pct,
            orders_per_visit,
            // 62A-B — khung kỳ đã dùng (chế độ ngày: from = to = date)
            from,
            to,
            mode,
        };
    }

    /**
     * §7 — Xử lý + lưu ảnh hiện trường. Nén/resize cạnh dài ≤ 1600px (jimp), xuất JPEG.
     * Gọi từ route multipart trong index.js (không qua execute2). Trả file_id (url dựng ở route).
     * 64A: ảnh MỚI ưu tiên MinIO (prefix `visits/`, file_id = URL đầy đủ — photoUrl giữ nguyên
     * URL tuyệt đối nên hiển thị không cần sửa view); MinIO chưa cấu hình/lỗi → ghi ổ đĩa
     * như cũ (file_id tương đối, ghép photo_base). Ảnh cũ KHÔNG di trú — hai cơ chế song song.
     * @param {{buffer:Buffer, mimetype:string}} file
     * @param {{context?:string, ref?:string}} opts
     */
    async upload(file, opts = {}) {
        if (!file || !file.buffer) throw new Error('Thiếu file ảnh');
        if (!isAllowedMime(file.mimetype)) throw new Error('Định dạng không hợp lệ (chỉ jpg/jpeg/png)');
        const img = await Jimp.read(file.buffer);
        if (img.bitmap.width > MAX_EDGE || img.bitmap.height > MAX_EDGE) {
            img.scaleToFit(MAX_EDGE, MAX_EDGE);
        }
        img.quality(80);
        const out = await img.getBufferAsync(Jimp.MIME_JPEG);

        const now = new Date();
        const meta = {
            width: img.bitmap.width,
            height: img.bitmap.height,
            bytes: out.length,
            context: normalizeContext(opts.context),
            ref: opts.ref || null,
        };

        const provider = await this._safe(() => getProvider(this.db, this.context), null);
        if (provider && provider.isConfigured()) {
            try {
                const mm = String(now.getMonth() + 1).padStart(2, '0');
                const key = `visits/${now.getFullYear()}/${mm}/${crypto.randomUUID()}.jpg`;
                const { url } = await provider.putObjectAt(key, out, { contentType: 'image/jpeg' });
                return Object.assign({ file_id: url }, meta);
            } catch (e) {
                // MinIO lỗi lúc chạy (mạng/bucket) → không chặn hiện trường, rơi về ổ đĩa.
                if (this.log) this.log.warn({ err: e.message, model: 'rt.mobile' }, 'minio upload failed, fallback local');
            }
        }

        const fileId = buildFileId(now.getFullYear(), now.getMonth() + 1, crypto.randomUUID(), 'jpg');
        const app = this.db.app;
        const publicDir = (app.config && app.config.public_dir) || path.join(app.app_dir, 'public');
        const fullPath = path.join(publicDir, fileId);
        fs.mkdirSync(path.dirname(fullPath), { recursive: true });
        fs.writeFileSync(fullPath, out);

        return Object.assign({ file_id: fileId }, meta);
    }

    /** Chạy fn, nuốt lỗi tích hợp (model phụ trợ có thể chưa nạp) → trả fallback. */
    async _safe(fn, fallback) {
        try {
            return await fn();
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message, model: 'rt.mobile' }, 'soft-fail');
            return fallback;
        }
    }

    /** Đọc quy tắc đi tuyến từ res.setting (category 'route') → object rules Contract §1.1. */
    async _rules() {
        const Setting = this.db.getModel('res.setting');
        const rows = await Setting.search([['category', '=', 'route']]);
        const raw = {};
        for (const s of rows) raw[s.id] = s._value;
        const rules = buildRules(raw);
        // Goong Maptiles cho App render bản đồ (D6) — đổi key không cần đăng nhập lại.
        // Dùng MAPTILES key (render tile client), KHÔNG phải REST api_key. Lấy từ Cấu hình Admin chung.
        Object.assign(rules, await this._goong());
        return rules;
    }

    /** Cấu hình bản đồ Goong cho client (maptiles key + style url). */
    async _goong() {
        try {
            const Setting = this.db.getModel('res.setting');
            let key = await Setting.readStr('goong.maptiles_key');
            if (!key || key === '-') key = '';
            const enabled = (await Setting.readStr('goong.enabled')) === 'true';
            const out = { goong_enabled: enabled, goong_maptiles_key: key };
            if (key) out.goong_style_url = `https://tiles.goong.io/assets/goong_map_web.json?api_key=${key}`;
            return out;
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'goong config read fail');
            return { goong_enabled: false, goong_maptiles_key: '' };
        }
    }

    /** Danh sách id tuyến mà sale đang đăng nhập được phân công. */
    async _my_route_ids() {
        const Assign = this.db.getModel('rt.route.assignment');
        const rows = await Assign.search([['saleman', '=', this.user.id]]);
        return [...new Set(rows.map((r) => r.route))];
    }

    /**
     * 75A — Khối `scope` cho bootstrap/delta: phạm vi HIỆN HÀNH (tuyến phân công hiệu lực tại as_of + KH hợp 3 nguồn
     * qua scopeOfSaleman → unionCustomerIdsOfSaleman). Tính LỖI → trả null → payload KHÔNG có scope (App không dọn gì).
     */
    async _scope(asOf) {
        try {
            const s = await scopeOfSaleman(this.db, this.user.id, new Date(asOf));
            return { complete: true, as_of: asOf, route_ids: s.route_ids, customer_ids: s.customer_ids };
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message, model: 'rt.mobile', saleman: this.user.id }, 'scope: tính phạm vi lỗi — không gửi scope');
            return null;
        }
    }

    /**
     * 75A — Tuyến MỚI VÀO phạm vi kể từ token: phân công mới ghi/sửa (updated_at > token) hoặc from_date vừa tới
     * (from_date > token, ≤ hôm nay) và đang hiệu lực. Delta chỉ gửi route/line có updated_at > token nên tuyến
     * vừa vào phạm vi (dòng không đổi) sẽ không bao giờ tới App — có scope, App đã dọn KH của tuyến tương lai
     * → phải gửi lại TOÀN BỘ route + lines của tuyến đó. Không token → [] (bootstrap đã gửi đủ). Soft-fail → [].
     */
    async _newly_scoped_route_ids(sinceToken) {
        if (!sinceToken) return [];
        return this._safe(async () => {
            const rows = await this.db.getModel('rt.route.assignment').search([['saleman', '=', this.user.id]]);
            const since = moment(sinceToken);
            const sinceDay = since.clone().startOf('day');
            // from_date so ở MỨC NGÀY: from_date (00:00) mới hơn NGÀY của token ⇒ hiệu lực bắt đầu sau lần sync trước.
            const fresh = _effective(rows, new Date()).filter((a) =>
                (a.updated_at && moment(a.updated_at).isAfter(since))
                || (a.from_date && moment(a.from_date).startOf('day').isAfter(sinceDay)));
            return [...new Set(fresh.map((a) => a.route).filter((x) => x != null))];
        }, []);
    }

    /** C1 — KH gán trực tiếp + tự tạo của sale (mọi thời điểm). Soft-fail (thiếu model) → []. */
    async _direct_customer_ids() {
        return this._safe(() => directCustomerIdsOfSaleman(this.db, this.user.id), []);
    }

    /**
     * C1 — KH gán trực tiếp/tự tạo THAY ĐỔI kể từ sync_token (delta): dòng gán mới
     * (rt_customer_saleman.updated_at > token) + KH sale tạo có hồ sơ đổi (wh.customer.updated_at > token).
     * Không token (lần đầu) → toàn bộ. Soft-fail → [].
     */
    async _direct_customer_ids_changed(sinceToken) {
        return this._safe(async () => {
            const since = sinceToken ? [['updated_at', '>', sinceToken]] : [];
            const Cust = this.db.getModel('wh.customer');
            const [rows, created] = await Promise.all([
                this.db.getModel('rt.customer.saleman').search([['saleman', '=', this.user.id], ...since], { fields: ['customer'], limit: 100000 }),
                Cust.search([['created_by_saleman', '=', this.user.id], ...since], { fields: ['id'], limit: 100000 }),
            ]);
            const out = new Set([...rows.map((r) => r.customer), ...created.map((c) => c.id)].filter((x) => x != null));
            // KH gán TAY đổi hồ sơ (tên/SĐT/toạ độ) sau token: dòng gán không đổi updated_at → phải
            // dò theo chính wh.customer của các KH đang gán (không lọc token ở dòng gán).
            if (sinceToken) {
                const all = await this.db.getModel('rt.customer.saleman').search([['saleman', '=', this.user.id]], { fields: ['customer'], limit: 100000 });
                const ids = [...new Set(all.map((r) => r.customer).filter((x) => x != null && !out.has(x)))];
                if (ids.length) {
                    const changed = await Cust.search([['id', 'IN', ids], ['updated_at', '>', sinceToken]], { fields: ['id'], limit: 100000 });
                    for (const c of changed) out.add(c.id);
                }
            }
            return [...out];
        }, []);
    }

    /** Map {id → route} từ mảng tuyến đã tải (bootstrap). */
    _index_routes(routes) {
        const out = {};
        for (const r of routes || []) out[r.id] = r;
        return out;
    }

    /**
     * Map tuyến {id → {id, unlimited, visit_weekdays, active}} cho THỨ HIỆU LỰC (lib/schedule.effectiveWeekdays).
     * Soft-fail (thiếu model/cột) → {} = mọi dòng theo weekdays cấp dòng → mọi ngày (hành vi cũ).
     */
    async _routes_map(routeIds) {
        if (!routeIds || !routeIds.length) return {};
        try {
            const rows = await this.db.getModel('rt.route').search([['id', 'IN', routeIds]], { fields: ['id', 'unlimited', 'visit_weekdays', 'active'] });
            const out = {};
            for (const r of rows) out[r.id] = r;
            return out;
        } catch (e) {
            return {};
        }
    }

    async _customers_by_ids(ids) {
        if (!ids.length) return [];
        const Cust = this.db.getModel('wh.customer');
        const rows = await Cust.search([['id', 'IN', ids]], {
            includes: ['address'],
            fields: ['*', 'address.lat', 'address.lng'],
        });
        // Toạ độ per-KH (rt_customer_ext) phủ lên address_lat/lng — dùng cho sync_bootstrap/
        // sync_delta/today_route. Soft-fail → giữ toạ độ address (dữ liệu cũ).
        try {
            await this.db.getModel('rt.customer.ext').overlay_coords(rows);
        } catch (e) { /* thiếu model (test/module tắt) → dùng address */ }
        return rows;
    }

    async _salable_products() {
        // ĐỒNG NHẤT với luồng đặt đơn (bt.product.search_by_sale_price): cùng DANH SÁCH
        // (qua sale.price.products — tôn trọng bảng giá loại-trừ) + cùng GIÁ (theo bảng giá của
        // chủ hàng). Chưa cấu hình bảng giá → fallback toàn bộ salable + list_price.
        //
        // NGUYÊN TẮC (chống tái diễn regression 455157e8): endpoint MOBILE đã gác quyền ở CỬA VÀO
        // (chỉ CVKD xác thực gọi được) và phạm vi dữ liệu do THAM SỐ quyết định (owner từ chính
        // StorerUser.mine() của sale + sale_price từ setting). Model gọi NỘI BỘ bên trong KHÔNG
        // truyền user context — truyền vào là kiểm quyền lần 2 bằng bộ khoá KHÁC (sale.price đòi
        // VIEW_ORDER/ALL_STORER của web) → chặn nhầm chính CVKD hợp lệ: search override của
        // sale.price scope theo party/storer → ném lỗi hoặc lọc rỗng → rơi fallback → GIÁ 0đ.
        // Chỉ truyền user context khi model cần biết user để LỌC dữ liệu (vd mine()).
        const { sale_price, owner } = await this._sale_price_ctx();
        let rows;
        let priceSource = 'fallback';
        let priceError = null;
        if (sale_price) {
            try {
                const SalePrice = this.db.getModel('sale.price'); // KHÔNG user context — như bản cũ chạy tốt
                rows = await SalePrice.products([], { check_availability: false, sale_price, owner, limit: 1000000 });
                priceSource = 'sale_price';
            } catch (e) {
                // THÔI NUỐT LỖI: bảng giá không áp được mà trả giá 0đ "trông hợp lệ" là cách
                // sale báo giá sai cho khách. Log mức ERROR đủ ngữ cảnh + phơi cờ cho App.
                if (this.log) {
                    this.log.error(
                        { err: e.message, user: this.user && this.user.username, owner, sale_price },
                        'rt.mobile sale.price.products THẤT BẠI → fallback SP thô + list_price (giá bảng giá KHÔNG áp được)'
                    );
                }
                rows = null;
                priceError = e.message;
            }
        }
        if (!rows) {
            const Product = this.db.getModel('product');
            rows = await Product.search([['salable', '=', true]], { fields: ['id', 'code', 'name', 'list_price'] });
        }
        if (!rows.length) return { products: [], price_source: priceSource, price_error: priceError };
        const ids = rows.map((r) => r.id);
        const Units = this.db.getModel('product.units');
        const unitRows = await Units.search([['product', 'IN', ids]]);
        const byProduct = {};
        for (const u of unitRows) {
            (byProduct[u.product] = byProduct[u.product] || []).push({ unit: u.unit, barcode: u.barcode });
        }
        // Tồn KHẢ DỤNG cho App offline (bootstrap) — lỗi không được làm vỡ catalog:
        // soft-fail → available/stock_at = null (App hiểu là "chưa có số tồn").
        let stock = null;
        try {
            stock = await this._stock_available(ids, owner);
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'rt.mobile _stock_available soft-fail → available=null');
        }
        // A3 (đợt 2): thành phần combo + GIÁ KHAI THEO COMBO — App bung combo hiện đơn giá từng
        // SP lẻ. Soft-fail → {} (SP nào cũng is_combo=false, items=[]), không vỡ catalog.
        const comboItems = await this._combo_items(ids);
        // Giữ NGUYÊN contract phần tử {id, code, name, list_price, units, available, stock_at}
        // (+ is_combo, items từ A3 — additive); list_price = giá bảng giá (sale.price.products trả
        // cột `price`), fallback list_price gốc.
        // Bao ngoài {products, price_source, price_error} để App biết bảng giá có áp được không.
        const products = rows.map((r) => ({
            id: r.id,
            code: r.code,
            name: r.name,
            list_price: (r.price != null) ? r.price : r.list_price,
            units: byProduct[r.id] || [],
            available: stock ? (stock.byId[r.id] != null ? stock.byId[r.id] : 0) : null,
            stock_at: stock ? stock.stock_at : null,
            is_combo: !!comboItems[r.id],
            items: comboItems[r.id] || [],
        }));
        return { products, price_source: priceSource, price_error: priceError };
    }

    /**
     * A3 — Thành phần combo theo product id: { [comboId]: [{ item, code, name, quantity, qty_unit,
     * unit, price }] }. `price` = product_combo.price ("Giá 1 đơn vị" KHAI THEO COMBO) — TUYỆT ĐỐI
     * không phải giá bán lẻ / bảng giá của SP lẻ; App phải ghi nhãn "giá trong combo".
     * `quantity` = SL theo ĐVCB (định mức), `qty_unit` + `unit` = SL theo ĐVT khai → App hiện
     * "N × ĐVT × giá". Chỉ để HIỂN THỊ — cách tính tiền đơn không đổi.
     * Soft-fail (thiếu model/lỗi truy vấn) → {}.
     */
    async _combo_items(ids) {
        if (!ids || !ids.length) return {};
        return this._safe(async () => {
            const Combo = this.db.getModel('product.combo');
            const rows = await Combo.search([['product', 'IN', ids]], { limit: 100000 });
            if (!rows || !rows.length) return {};
            const itemIds = [...new Set(rows.map((r) => r.item).filter((x) => x != null))];
            const Product = this.db.getModel('product');
            const prods = itemIds.length
                ? await Product.search([['id', 'IN', itemIds]], { fields: ['id', 'code', 'name'], limit: 100000 })
                : [];
            const prodById = {};
            for (const p of prods) prodById[p.id] = p;
            const num = (v) => (v == null || v === '' ? null : Number(v));
            const out = {};
            for (const r of rows) {
                const p = prodById[r.item] || {};
                (out[r.product] = out[r.product] || []).push({
                    item: r.item,
                    code: p.code || null,
                    name: p.name || null,
                    quantity: num(r.quantity),
                    qty_unit: num(r.qty_unit),
                    unit: r.unit != null ? r.unit : null,
                    price: num(r.price),
                });
            }
            return out;
        }, {});
    }

    /**
     * Tồn KHẢ DỤNG theo chủ hàng: available = instock − pending — TÁI DÙNG đúng công thức
     * sale.order.check_availability (như bt.saleman preview/read_order), KHÔNG dựng logic tồn mới.
     * Giá trị giữ nguyên instock − pending (có thể ≤ 0 khi pending vượt tồn) — không clamp.
     * GHI CHÚ: không xác định được owner (user chưa gán chủ hàng) → trả TỔNG tồn mọi chủ hàng
     * từ vw_product_instock, KHÔNG trừ được pending (pending chỉ tính theo từng owner).
     */
    async _stock_available(ids, owner) {
        const stock_at = new Date().toISOString();
        const byId = {};
        if (!ids.length) return { byId, stock_at };
        if (owner) {
            const SaleOrder = this.db.getModel('sale.order');
            // order_id = 0: không có đơn hiện hành cần loại trừ khỏi pending.
            const avail = await SaleOrder.check_availability(0, owner, ids);
            for (const p of ids) {
                const a = avail[p] || { instock: 0, pending: 0 };
                byId[p] = (Number(a.instock) || 0) - (Number(a.pending) || 0);
            }
        } else {
            const rs = await this.db.pool.query({
                text: 'SELECT id, quantity FROM vw_product_instock WHERE id = ANY($1)',
                values: [ids],
            });
            for (const p of ids) byId[p] = 0;
            for (const row of rs.rows) byId[row.id] = Number(row.quantity) || 0;
        }
        return { byId, stock_at };
    }

    /**
     * Tồn khả dụng REALTIME cho màn chọn SP lúc lên đơn (63A).
     * Body: { owner?, products: int[] } — App gửi owner = chủ hàng ĐANG CHỌN + id các SP
     * ĐANG HIỂN THỊ (vài chục). Thiếu owner → fallback _sale_price_ctx (storers[0]) để App
     * bản cũ không vỡ — cùng hạn chế storers[0] đã ghi ở _sale_price_ctx.
     * ⚠️ KHÔNG còn nhánh "products rỗng → toàn bộ catalog" (từng trả 76k SP về điện thoại)
     * — rỗng/không gửi → items [].
     * COMBO (đơn vị ảo, kho không nhập) → available tính TỪ SP lẻ:
     * min theo thành phần của floor(khả_dụng_item / định_mức) — sale/lib/combo_stock.js.
     * BE-7 Mức 2: body nhận thêm cart [{product, quantity, unit?}] (giỏ hiện tại) —
     * SP lẻ là tài nguyên DÙNG CHUNG giữa các combo, nên tồn combo tính trên phần
     * CÒN LẠI sau khi giỏ đã chiếm (cart nở qua explodeToBaseItems, cộng dồn).
     * cart rỗng/thiếu → tồn theo kho như cũ. SP THƯỜNG không trừ giỏ — App tự trừ
     * được (quan hệ 1-1, App biết giỏ); BE chỉ làm phần App không biết (định mức combo).
     * Trả { items: [{ product, available, is_combo }], stock_at } — available = instock − pending.
     */
    async products_stock(arg) {
        arg = arg || {};
        const ids = Array.isArray(arg.products)
            ? [...new Set(arg.products.map(Number).filter((n) => Number.isInteger(n) && n > 0))]
            : [];
        if (!ids.length) return { items: [], stock_at: new Date().toISOString() };
        let owner = parseInt(arg.owner, 10);
        if (!Number.isInteger(owner) || owner <= 0) {
            owner = (await this._sale_price_ctx()).owner;
        }
        // Phân loại combo vs SP thường (combo = có dòng thành phần trong product_combo).
        // Soft-fail (thiếu model) → coi như không có combo, tồn tính như cũ.
        const comboSet = await this._safe(async () => {
            const Combo = this.db.getModel('product.combo');
            const rows = await Combo.search([['product', 'IN', ids]], { fields: ['product'] });
            return new Set(rows.map((r) => r.product));
        }, new Set());
        const normalIds = ids.filter((p) => !comboSet.has(p));
        const { byId, stock_at } = await this._stock_available(normalIds, owner);
        // Mức 2 — giỏ hiện tại → nhu cầu SP lẻ cộng dồn; soft-fail → coi như giỏ trống.
        const cartDemand = await this._safe(async () => {
            if (!Array.isArray(arg.cart) || !arg.cart.length) return new Map();
            return explodeToBaseItems(this.db, arg.cart);
        }, new Map());
        const comboAvail = await this._safe(
            async () => comboAvailable(this.db, [...comboSet], owner, cartDemand), {});
        return {
            items: ids.map((product) => (comboSet.has(product)
                ? { product, available: comboAvail[product] != null ? comboAvail[product] : 0, is_combo: true }
                : { product, available: byId[product] != null ? byId[product] : 0, is_combo: false })),
            stock_at,
        };
    }

    /**
     * Bảng giá + chủ hàng của sale hiện tại — ĐỒNG NHẤT bt.saleman: bảng giá = setting
     * bt.saleman.sale_price, override theo chủ hàng (storer) đầu tiên (bt.saleman.sale_price.<id>).
     * Trả { sale_price, owner }. Chưa cấu hình / lỗi → { sale_price: 0, owner: null }.
     *
     * TODO (báo cáo 58 §8 — NGOÀI phạm vi đợt sale-price-by-owner): vẫn dùng
     * storers[0] → sẽ SAI BẢNG GIÁ khi CVKD có NHIỀU chủ hàng, đặc biệt khi
     * OFFLINE (hàm này phục vụ catalog offline sync_bootstrap + products_stock,
     * không biết owner đang chọn tại thời điểm dùng). Xử lý đợt sau — chuyển
     * sang btnet/lib/sale_price.js salePriceForOwner(owner đang chọn).
     * Xem docs/dms-plan/58_BAO_CAO_LOI_BANG_GIA.md §8.
     */
    async _sale_price_ctx() {
        try {
            const ctx = this.context || { user: this.user };
            const Setting = this.db.getModel('res.setting', ctx);
            let salePrice = await Setting.readInt('bt.saleman.sale_price', 0);
            const StorerUser = this.db.getModel('wh.storer.user', ctx);
            const storers = await StorerUser.mine();
            const owner = storers.length > 0 ? storers[0].id : null;
            if (owner) {
                salePrice = await Setting.readInt('bt.saleman.sale_price.' + owner, salePrice);
            }
            return { sale_price: salePrice || 0, owner };
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'rt.mobile _sale_price_ctx soft-fail');
            return { sale_price: 0, owner: null };
        }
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
        // 64B-BE.2 — lượt IN_PROGRESS của CHÍNH sale: App cài lại máy/đổi máy mất DB local
        // vẫn thấy lượt treo ngay sau đăng nhập → mirror local, resume/check-out được.
        const open_visit = await this._open_visit();
        const routeIds = await this._my_route_ids();
        // C1 — phạm vi KH = HỢP (tuyến ∪ gán trực tiếp ∪ tự tạo). Soft-fail → chỉ tuyến (như cũ).
        const directIds = await this._direct_customer_ids();
        // 75A — phạm vi hiện hành để App đối soát (soft-fail → không có khối scope).
        const scope = await this._scope(serverTime);
        if (!routeIds.length && !directIds.length) {
            // Vẫn tính trạng thái giá — App cần biết bảng giá có áp được không kể cả khi chưa có tuyến.
            const sp0 = await this._salable_products();
            return Object.assign(buildBootstrap({
                serverTime, rules, routes: [], route_lines: [], customers: [], products: [], surveys: [],
                price_source: sp0.price_source, price_error: sp0.price_error, scope,
            }), { open_visit });
        }
        let routes = [];
        let route_lines = [];
        if (routeIds.length) {
            const Route = this.db.getModel('rt.route');
            const Line = this.db.getModel('rt.route.line');
            routes = await Route.search([['id', 'IN', routeIds], ['active', '=', true]]);
            const rawLines = await Line.search([['route', 'IN', routeIds], ['active', '=', true]], { orderBy: 'sequence ASC' });
            // Bug 07/09: App đọc route_lines.weekdays (1..7) → gửi THỨ HIỆU LỰC (dòng → tuyến 2..8→1..7 → mọi ngày)
            // thay giá trị thô để App tự đúng lịch, không sửa App.
            route_lines = applyEffectiveWeekdays(rawLines, this._index_routes(routes));
        }
        const customerIds = [...new Set([...route_lines.map((l) => l.customer), ...directIds])];
        const customers = await this._customers_by_ids(customerIds);
        const sp = await this._salable_products();
        const surveys = await this._active_surveys();
        return Object.assign(buildBootstrap({
            serverTime, rules, routes, route_lines, customers, products: sp.products, surveys,
            price_source: sp.price_source, price_error: sp.price_error, scope,
        }), { open_visit });
    }


    /**
     * 64B-BE.2 — Lượt viếng thăm ĐANG MỞ của chính sale đăng nhập (null nếu không có).
     * CHỈ trả visit của this.user.id — không lộ lượt của sale khác. Soft-fail → null
     * (không làm vỡ bootstrap nếu bảng visit lỗi).
     */
    async _open_visit() {
        return this._safe(async () => {
            const Visit = this.db.getModel('rt.visit');
            const v = (await Visit.search(
                [['saleman', '=', this.user.id], ['status', '=', Visit.STATUS.IN_PROGRESS]],
                { orderBy: 'checkin_at DESC', limit: 1 }
            ))[0];
            if (!v) return null;
            let customer_name = '';
            try {
                const c = await this.db.getModel('wh.customer').findById(v.customer);
                customer_name = (c && (c.name || c.code)) || '';
            } catch (e) { /* tên chỉ để hiển thị — thiếu vẫn trả lượt */ }
            return {
                id: v.id,
                client_uuid: v.client_uuid || null,
                customer: v.customer,
                customer_name,
                opened_at: v.checkin_at || null,
                lat: v.checkin_lat != null ? v.checkin_lat : null,
                lng: v.checkin_lng != null ? v.checkin_lng : null,
            };
        }, null);
    }

    /**
     * §2.1 — Lịch đi tuyến hôm nay (đã sắp thứ tự theo sequence). Body: { date, lat?, lng? }
     */
    async today_route(arg) {
        arg = arg || {};
        const date = arg.date || moment().format('YYYY-MM-DD');
        const routeIds = await this._my_route_ids();
        if (!routeIds.length) return { date, points: [], optimized: false, total_distance_m: 0 };

        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', 'IN', routeIds], ['active', '=', true]], { orderBy: 'sequence ASC' });
        // THỨ HIỆU LỰC (bug 07/09): tải tuyến kèm unlimited + visit_weekdays (1 truy vấn) → dòng → tuyến → mọi ngày.
        const routesById = await this._routes_map(routeIds);
        const scheduled = scheduledLines(lines, date, routesById);
        const customerIds = [...new Set(scheduled.map((l) => l.customer))];

        const custRows = await this._customers_by_ids(customerIds);
        const custById = {};
        for (const c of custRows) {
            custById[c.id] = {
                name: c.name ?? null,
                lat: c.address_lat ?? c.lat ?? null,
                lng: c.address_lng ?? c.lng ?? null,
                address_text: c.address_raw || '',
            };
        }

        let visitedSet = new Set();
        let checkinSet = new Set();
        const lastByCust = {};
        if (customerIds.length) {
            const Visit = this.db.getModel('rt.visit');
            const start = moment(date).startOf('day').toDate();
            const end = moment(date).endOf('day').toDate();
            const todayVisits = await Visit.search([['saleman', '=', this.user.id], ['customer', 'IN', customerIds], ['checkin_at', '>=', start], ['checkin_at', '<=', end]]);
            visitedSet = new Set(todayVisits.filter((v) => v.status === 2).map((v) => v.customer));
            // checkin_today = có visit hôm nay CHƯA HUỶ (status ≠ 9), kể cả đang mở/đang thực hiện —
            // để App phân biệt "đã check-in" và "đã check-out" (visitedSet) sau khi đổi máy/cài lại.
            checkinSet = new Set(todayVisits.filter((v) => v.status !== 9).map((v) => v.customer));
            const lastVisits = await Visit.search([['saleman', '=', this.user.id], ['customer', 'IN', customerIds]], { orderBy: 'checkin_at DESC' });
            for (const v of lastVisits) {
                if (!lastByCust[v.customer]) lastByCust[v.customer] = v.checkin_at;
            }
        }

        const origin = (arg.lat != null && arg.lng != null) ? { lat: arg.lat, lng: arg.lng } : null;
        const points = scheduled.map((l) => shapeTodayPoint(l, custById[l.customer], {
            visited: visitedSet.has(l.customer),
            last_visit_at: lastByCust[l.customer] || null,
            checkin_today: checkinSet.has(l.customer),
            checkout_today: visitedSet.has(l.customer),
            origin,
        }));
        const total_distance_m = points.reduce((s, p) => s + (p.distance_m || 0), 0);
        return { date, points, optimized: false, total_distance_m };
    }

    /**
     * §2.2 — Briefing đầu ngày: KPI mục tiêu + khuyến mãi + thông báo. Body: { date }
     */
    async day_briefing(arg) {
        arg = arg || {};
        const date = arg.date || moment().format('YYYY-MM-DD');
        const kpi_target = await this._kpi_target(date);
        const promotions = await this._safe(async () => {
            const Promo = this.db.getModel('sale.promo');
            if (typeof Promo.search !== 'function') return [];
            const rows = await Promo.search([['active', '=', true]], { limit: 50 });
            return rows.map((p) => ({ id: p.id, name: p.name }));
        }, []);
        return { kpi_target, promotions, announcements: [] };
    }

    async _kpi_target(date) {
        const revenue = await this._safe(async () => {
            const Target = this.db.getModel('bt.target');
            const d = moment(date).toDate();
            const targets = await Target.search([['from_date', '<=', d], ['to_date', '>=', d]], { orderBy: 'to_date DESC' });
            return targets.length ? Number(targets[0].amount) || 0 : 0;
        }, 0);
        const visits = await this._safe(async () => {
            const today = await this.today_route({ date });
            return today.points.length;
        }, 0);
        return { revenue, visits };
    }

    /**
     * 62A-B — Chuẩn hoá tham số kỳ của daily_kpi → { mode, from, to } (YYYY-MM-DD).
     * mode 'day' (mặc định): from = to = date, GIỮ NGUYÊN hành vi cũ (không thêm validate).
     * 'range'/'month': bắt buộc from+to; from>to / kỳ tương lai / dài quá 366 ngày → lỗi rõ.
     */
    _kpi_period(arg) {
        const mode = arg.mode || ((arg.from || arg.to) ? 'range' : 'day');
        if (mode === 'day') {
            const date = arg.date || moment().format('YYYY-MM-DD');
            return { mode: 'day', from: date, to: date };
        }
        if (mode !== 'range' && mode !== 'month') {
            throw new Error(`mode không hợp lệ: ${mode} (day | range | month)`);
        }
        if (!arg.from || !arg.to) throw new Error('Xem lũy kế cần đủ from và to (YYYY-MM-DD)');
        const mFrom = moment(arg.from, 'YYYY-MM-DD');
        const mTo = moment(arg.to, 'YYYY-MM-DD');
        if (!mFrom.isValid() || !mTo.isValid()) throw new Error('from/to không hợp lệ (YYYY-MM-DD)');
        if (mFrom.isAfter(mTo, 'day')) throw new Error(`Kỳ không hợp lệ: from (${arg.from}) sau to (${arg.to})`);
        if (mFrom.isAfter(moment(), 'day')) throw new Error(`Kỳ ở tương lai (từ ${arg.from}) — chưa có dữ liệu`);
        const days = mTo.diff(mFrom, 'days') + 1;
        if (days > 366) throw new Error(`Kỳ quá dài: ${days} ngày (tối đa 366)`);
        return { mode, from: mFrom.format('YYYY-MM-DD'), to: mTo.format('YYYY-MM-DD') };
    }

    /**
     * 62A-B — UNION KH (distinct) có trong lịch tuyến của MỌI ngày trong kỳ — mẫu số độ phủ
     * lũy kế. Tải rt_route_line MỘT LẦN rồi chiếu ngày thuần JS bằng scheduledLines (lib/schedule =
     * lớp bọc iso 1..7 của route_bridge.effectiveLineDays — 09/09 hai engine dùng CHUNG quy tắc:
     * DB lưu 2..8, dòng ghi đè tuyến, unlimited = mọi ngày; chỉ khác đơn vị trả về).
     * Lịch chỉ phụ thuộc THỨ trong tuần → tối đa 7 lần chiếu, kỳ 31 ngày không thêm query nào.
     */
    async _scheduled_union_customers(mFrom, mTo) {
        const routeIds = await this._my_route_ids();
        if (!routeIds.length) return new Set();
        const Line = this.db.getModel('rt.route.line');
        const lines = await Line.search([['route', 'IN', routeIds], ['active', '=', true]]);
        const routesById = await this._routes_map(routeIds); // thứ hiệu lực — cùng cách today_route
        const union = new Set();
        const seenDow = new Set();
        for (let d = mFrom.clone(); d.isSameOrBefore(mTo, 'day') && seenDow.size < 7; d.add(1, 'day')) {
            const dow = d.isoWeekday();
            if (seenDow.has(dow)) continue;
            seenDow.add(dow);
            for (const l of scheduledLines(lines, d.format('YYYY-MM-DD'), routesById)) {
                if (l.customer != null) union.add(l.customer);
            }
        }
        return union;
    }

    /**
     * 62A-B — Target doanh số theo kỳ: mỗi bt.target GIAO [from,to] góp
     * amount × số_ngày_giao / số_ngày_kỳ_target; CỘNG mọi target giao (kỳ vắt 2 tháng
     * → cộng phần của cả 2). Không target giao → 0.
     */
    async _target_prorata(mFrom, mTo) {
        const Target = this.db.getModel('bt.target');
        const targets = await Target.search([
            ['from_date', '<=', mTo.clone().endOf('day').toDate()],
            ['to_date', '>=', mFrom.clone().startOf('day').toDate()],
        ]);
        let sum = 0;
        for (const t of targets) {
            const tFrom = moment(t.from_date).startOf('day');
            const tTo = moment(t.to_date).startOf('day');
            const targetDays = tTo.diff(tFrom, 'days') + 1;
            if (targetDays <= 0) continue;
            const oFrom = moment.max(tFrom, mFrom.clone().startOf('day'));
            const oTo = moment.min(tTo, mTo.clone().startOf('day'));
            const overlapDays = oTo.diff(oFrom, 'days') + 1;
            if (overlapDays <= 0) continue;
            sum += (Number(t.amount) || 0) * overlapDays / targetDays;
        }
        return Math.round(sum);
    }

    /**
     * §5.1 — Hồ sơ 360° của 1 khách: thông tin + đơn gần đây + công nợ + ghi chú + viếng thăm gần nhất.
     * Body: { customer }
     */
    async customer_360(arg) {
        arg = arg || {};
        const customerId = arg.customer;
        const Cust = this.db.getModel('wh.customer');
        const rows = await Cust.search([['id', '=', customerId]], { includes: ['address'], fields: ['*', 'address.lat', 'address.lng'] });
        // Toạ độ per-KH (ext) phủ lên address — App xem đúng toạ độ cửa hàng.
        try {
            await this.db.getModel('rt.customer.ext').overlay_coords(rows);
        } catch (e) { /* thiếu model → dùng address */ }
        const customer = rows[0] || null;

        const orders = await this._safe(async () => {
            const Order = this.db.getModel('sale.order');
            return Order.search([['customer', '=', customerId]], { orderBy: 'created_at DESC', limit: 10 });
        }, []);
        const debt = await this._safe(async () => {
            const Order = this.db.getModel('sale.order');
            const rs = await Order.search([['customer', '=', customerId]], { fields: [{ col: 'total_receivable', func: 'SUM', as: 'total' }], orderBy: [] });
            return { total_receivable: Number(rs[0] && rs[0].total) || 0 };
        }, { total_receivable: 0 });
        const last_visits = await this._safe(async () => {
            const Visit = this.db.getModel('rt.visit');
            return Visit.search([['customer', '=', customerId]], { orderBy: 'checkin_at DESC', limit: 5 });
        }, []);
        const notes = (customer && customer.notes) ? [{ text: customer.notes }] : [];
        // 34A — gộp trường ext (chủ cửa hàng/Zalo/FB) vào customer để App đổ sẵn màn Sửa
        // (thiếu thì sale sửa 1 trường sẽ mất giá trị cũ của các trường kia). Soft-fail giữ nguyên.
        if (customer) {
            await this._safe(async () => {
                const Ext = this.db.getModel('rt.customer.ext');
                const exts = await Ext.search([['customer', '=', customerId]], { limit: 1 });
                const e = exts[0];
                if (e) {
                    customer.contact_name = e.contact_name != null ? e.contact_name : null;
                    customer.zalo_phone = e.zalo_phone != null ? e.zalo_phone : null;
                    customer.zalo_account = e.zalo_account != null ? e.zalo_account : null;
                    customer.facebook_url = e.facebook_url != null ? e.facebook_url : null;
                }
            }, null);
        }
        // 34A — phân khúc hiện tại (N1..N4 | null) cho màn Sửa KH của App (không "mù" khi mở form).
        const segment = await this._safe(async () => {
            const Setting = this.db.getModel('res.setting');
            const cfg = parseSegments(await Setting.readStr('bt.saleman.segments'));
            const Member = this.db.getModel('sale.customer.group.member');
            const members = await Member.search([['customer', '=', customerId]], {
                includes: ['customer_group'], fields: ['*', 'customer_group.code'], limit: 1000,
            });
            const refs = [];
            for (const m of members) {
                if (m.customer_group_code) refs.push(m.customer_group_code);
                if (m.customer_group != null) refs.push(m.customer_group);
            }
            return segmentOfCustomer(cfg, refs);
        }, null);
        return { customer, segment, orders, debt, notes, last_visits };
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
            const rawLines = await Line.search([['route', 'IN', routeIds], ...sinceLine]);
            // Đổi thứ/unlimited CẤP TUYẾN (rt.route.updated_at > token, core bump khi write) → thứ hiệu lực của
            // MỌI dòng tuyến đó đổi dù dòng không đổi → gửi lại toàn bộ dòng của các tuyến vừa đổi (khử trùng).
            // 75A — tuyến vừa VÀO phạm vi (phân công mới / from_date vừa tới): gửi lại cả route lẫn toàn bộ dòng.
            const newlyScoped = (await this._newly_scoped_route_ids(sinceToken)).filter((id) => routeIds.includes(id));
            if (newlyScoped.length) {
                const seenR = new Set(changed.routes.map((r) => r.id));
                const extraR = await Route.search([['id', 'IN', newlyScoped], ['active', '=', true]]);
                for (const r of extraR) if (!seenR.has(r.id)) { changed.routes.push(r); seenR.add(r.id); }
            }
            const changedRouteIds = [...new Set([...changed.routes.map((r) => r.id), ...newlyScoped])];
            if (sinceToken && changedRouteIds.length) {
                const seen = new Set(rawLines.map((l) => l.id));
                const extra = await Line.search([['route', 'IN', changedRouteIds]]);
                for (const l of extra) if (!seen.has(l.id)) { rawLines.push(l); seen.add(l.id); }
            }
            // weekdays = THỨ HIỆU LỰC: cần cờ/thứ của tuyến chứa dòng (kể cả tuyến không đổi) → tải map tuyến.
            const routesById = await this._routes_map([...new Set(rawLines.map((l) => l.route))]);
            changed.route_lines = applyEffectiveWeekdays(rawLines, routesById);
            const tombDomains = [['model', '=', 'rt.route.line'], ['route', 'IN', routeIds]];
            if (sinceToken) tombDomains.push(['at', '>', sinceToken]);
            tombstones = await Tomb.search(tombDomains);
        }
        // C1 — KH gán trực tiếp/tự tạo thay đổi từ token + tombstone KH bị gỡ khỏi phạm vi sale
        // (model 'wh.customer', lọc theo saleman — KHÔNG theo tuyến). Chạy cả khi sale chưa có tuyến.
        const directChanged = await this._direct_customer_ids_changed(sinceToken);
        const customerIds = [...new Set([...changed.route_lines.map((l) => l.customer), ...directChanged])];
        changed.customers = await this._customers_by_ids(customerIds);
        const custTombs = await this._safe(async () => {
            const dom = [['model', '=', 'wh.customer'], ['saleman', '=', this.user.id]];
            if (sinceToken) dom.push(['at', '>', sinceToken]);
            const rows = await this.db.getModel('rt.tombstone').search(dom);
            return rows.filter((t) => t.model === 'wh.customer');
        }, []);
        // KH bị gỡ nhưng SAU ĐÓ được gán lại (có trong changed.customers) → không gửi deleted (App giữ KH).
        const keep = new Set(changed.customers.map((c) => c.id));
        tombstones = tombstones.concat(custTombs.filter((t) => !keep.has(t.ref_id)));
        changed.surveys = await this._active_surveys(sinceToken);
        const approvals = await this._approvals(sinceToken);
        // 75A — phạm vi hiện hành để App đối soát mỗi delta (soft-fail → không có khối scope).
        const scope = await this._scope(serverTime);

        return buildDelta({ serverTime, sinceToken, changed, tombstones, approvals, scope });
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
            if (d.reject_reason) item.reason = d.reject_reason;
            // B1: yêu cầu gia nhập tuyến — additive (type/customer/route) trên kind cũ để App cũ không vỡ;
            // duyệt xong dòng tuyến về qua changed.route_lines như mọi dòng khác.
            const rj = d.license_data && d.license_data.route_join;
            if (rj && rj.customer != null && rj.route != null) {
                item.type = 'route_join';
                item.customer = rj.customer;
                item.route = rj.route;
            }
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
