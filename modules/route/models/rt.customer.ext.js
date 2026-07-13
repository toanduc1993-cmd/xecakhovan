const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const { buildPointRows, splitCustomerFields, buildHistoryRows, customerCoords } = require('../lib/points');
const { normalizeAdmin } = require('../lib/import_points');
const { resolveCoords, sleep, GEOCODE_THROTTLE_MS } = require('../lib/geocode');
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
            // Toạ độ CỬA HÀNG (per-KH) — KHÔNG dùng res_address.lat/lng vì find_or_create tái sử dụng
            // bản ghi địa chỉ (nhiều KH cùng ward+line1 dùng chung 1 res_address → ghi là đè cả loạt).
            lat: { datatype: DATATYPES.FLOAT, label: 'Vĩ độ' },
            lng: { datatype: DATATYPES.FLOAT, label: 'Kinh độ' },
            coords_accuracy_m: { datatype: DATATYPES.FLOAT, label: 'Độ chính xác GPS (m)' },
            coords_updated_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Cập nhật toạ độ lúc' },
            coords_updated_by: { datatype: DATATYPES.INTEGER, label: 'Người cập nhật toạ độ', relationship: { model: 'user' } },
            coords_source: { datatype: DATATYPES.SHORT_STRING, label: 'Nguồn toạ độ' }, // 'sale_gps' | 'geocode' | 'admin' | 'import'
            coords_client_uuid: { datatype: DATATYPES.STRING, label: 'UUID lần cập nhật toạ độ (idempotent)' },
        }, db);
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            save: auth.MANAGE,
            save_full: auth.MANAGE,
            create_full: auth.MANAGE,
            set_status: auth.MANAGE,
            points: auth.VIEW,
            detail: auth.VIEW,
            history: auth.VIEW,
            missing_coords: auth.VIEW,
            set_coords: auth.MANAGE,
            import_points: auth.MANAGE,
        };
    }

    /* ===================== Import backup DMS (điểm bán) ===================== */

    /** Lazy-load + cache các entity con của 1 parent (kèm tên đã chuẩn hoá để so khớp). */
    async _entity_children(ctx, parentId) {
        if (!ctx.children[parentId]) {
            const r = await this.pool.query('SELECT id, name FROM res_address_entity WHERE parent = $1', [parentId]);
            ctx.children[parentId] = r.rows.map((e) => ({ id: e.id, _norm: normalizeAdmin(e.name) }));
        }
        return ctx.children[parentId];
    }

    /**
     * Resolve ward_id từ tên Tỉnh/Quận/Phường (backup DMS) qua res_address_entity.
     * Khớp theo tên đã bỏ prefix + bỏ dấu. Thử Phường thẳng dưới Tỉnh (2 cấp), nếu không
     * có thì qua Quận/Huyện (3 cấp). Không khớp → null.
     */
    async _resolve_ward_id(ctx, p) {
        const np = normalizeAdmin(p.province);
        const nw = normalizeAdmin(p.ward);
        if (!np || !nw) return null;
        const provId = ctx.provinces[np];
        if (!provId) return null;
        const lvl2 = await this._entity_children(ctx, provId);
        const direct = lvl2.find((e) => e._norm === nw);
        if (direct) return direct.id;
        const nd = normalizeAdmin(p.district);
        if (nd) {
            const dist = lvl2.find((e) => e._norm === nd);
            if (dist) {
                const lvl3 = await this._entity_children(ctx, dist.id);
                const w = lvl3.find((e) => e._norm === nw);
                if (w) return w.id;
            }
        }
        return null;
    }

    /**
     * import_points({ rows }) — tạo điểm bán mới từ backup DMS (đã map qua lib/import_points).
     * Trùng Mã KH → BỎ QUA (không ghi đè). Resolve địa chỉ → res.address (find_or_create);
     * không resolve được → vẫn tạo KH, chỉ thiếu địa chỉ hành chính (đếm unresolved_address).
     * Tạo wh.customer (code/name/SĐT/email/address_raw/meta) + rt_customer_ext (loại/trạng thái/…).
     * KH import được gắn nhóm "DMS import" + meta.dms_import.source='dms_backup' để dễ tách báo cáo.
     */
    async import_points(arg) {
        const rows = (arg && arg.rows) || [];
        // dryRun = XEM TRƯỚC: chỉ kiểm tra từng dòng (trùng mã → bỏ qua, thiếu địa chỉ hành chính…)
        // và trả preview + summary, KHÔNG tạo điểm bán, KHÔNG tạo nhóm DMS. Dùng cho bước "xem trước".
        const dryRun = !!(arg && arg.dryRun);
        const Cust = this.db.getModel('wh.customer', this.user ? { user: this.user } : undefined);
        const Address = this.db.getModel('res.address');

        const ctx = { provinces: {}, children: {} };
        const pr = await this.pool.query("SELECT id, name FROM res_address_entity WHERE parent IS NULL");
        for (const e of pr.rows) {
            ctx.provinces[normalizeAdmin(e.name)] = e.id;
        }

        // Nhãn KH đến từ backup DMS: nhóm "DMS import" (find-or-create) — hiện ở cột Nhóm KH +
        // lọc được trong báo cáo, KHÔNG đụng customer_type (giữ Loại KH thật). Bỏ qua khi dryRun.
        let dmsGroupId = null;
        if (!dryRun) {
            const Group = this.db.getModel('sale.customer.group');
            let dmsGroup = await Group.first([['code', '=', 'DMS_IMPORT']]);
            if (!dmsGroup) {
                dmsGroup = await Group.write({ code: 'DMS_IMPORT', name: 'DMS import' });
            }
            dmsGroupId = dmsGroup.id;
        }
        const now = new Date();

        let created = 0;
        let skipped = 0;
        let skippedPhone = 0;
        let unresolved = 0;
        let missingCoords = 0;
        const errors = [];
        const preview = [];
        for (let i = 0; i < rows.length; i++) {
            const p = rows[i];
            try {
                if (!p || !p.code) {
                    if (dryRun) preview.push({ row: i + 2, code: (p && p.code) || '', name: (p && p.name) || '', status: 'invalid', message: 'Thiếu mã khách hàng' });
                    continue;
                }
                const exist = await Cust.first([['code', '=', p.code]]);
                if (exist) {
                    skipped += 1;
                    if (dryRun) preview.push({ row: i + 2, code: p.code, name: p.name || '', status: 'skip', message: 'Trùng mã — sẽ bỏ qua' });
                    continue;
                }
                // Lỗ hổng #1 — chặn trùng SĐT (như save_full/create_customer): trùng → KHÔNG tạo.
                const phone = p.contact_number ? String(p.contact_number).trim() : '';
                if (phone) {
                    const dupPhone = await Cust.first([['contact_number', '=', phone]]);
                    if (dupPhone) {
                        skippedPhone += 1;
                        const msg = `Trùng SĐT với KH: ${dupPhone.code || ''} - ${dupPhone.name || ''}`;
                        if (dryRun) preview.push({ row: i + 2, code: p.code, name: p.name || '', status: 'skip', message: msg });
                        else errors.push({ row: i + 2, code: p.code, message: msg });
                        continue;
                    }
                }

                let addressId = null;
                let addrRec = null;
                const wardId = await this._resolve_ward_id(ctx, p);
                if (wardId) {
                    if (!dryRun) {
                        addrRec = await Address.find_or_create({ ward_id: wardId, line1: p.line1 || '' });
                        addressId = addrRec.id;
                    }
                } else {
                    unresolved += 1;
                }
                if (dryRun) {
                    // Ứng viên thiếu toạ độ: file không có lat/lng (geocode chỉ chạy ở lần ghi thật).
                    if (!(Number(p.lat) && Number(p.lng))) missingCoords += 1;
                    preview.push({ row: i + 2, code: p.code, name: p.name || '', status: 'create', message: wardId ? '' : 'Thiếu địa chỉ hành chính (vẫn tạo, chưa gắn toạ độ)' });
                    continue;
                }

                // Lỗ hổng #2 — gắn toạ độ per-KH vào rt_customer_ext (KHÔNG ghi res_address —
                // bản ghi địa chỉ DÙNG CHUNG nhiều KH, ghi vào là đè toạ độ cả loạt):
                // (1) lat/lng trong file ('import') → (2) thừa hưởng toạ độ addr trùng ('geocode')
                // → (3) geocode Goong ('geocode') → không được thì để trống, KHÔNG chặn import.
                let extCoords = null;
                const fLat = Number(p.lat), fLng = Number(p.lng);
                if (Number.isFinite(fLat) && Number.isFinite(fLng) && fLat !== 0 && fLng !== 0) {
                    extCoords = { lat: fLat, lng: fLng, source: 'import' };
                } else if (addrRec && addrRec.lat != null && addrRec.lng != null) {
                    // Địa chỉ trùng (KH cũ cùng chỗ) đã có toạ độ geocode → dùng lại, khỏi tốn quota.
                    extCoords = { lat: Number(addrRec.lat), lng: Number(addrRec.lng), source: 'geocode' };
                } else {
                    const geoText = [p.line1, p.ward, p.district, p.province].filter(Boolean).join(', ');
                    const coords = await resolveCoords(this.db, { address_raw: geoText }, { log: this.log, geocoder: this._geocoder });
                    if (coords.lat != null && coords.lng != null) {
                        extCoords = { lat: coords.lat, lng: coords.lng, source: 'geocode' };
                    }
                    // Goong tính quota theo request → giãn nhịp đúng số lần ĐÃ gọi API thật.
                    if (coords.geocoded) await sleep(GEOCODE_THROTTLE_MS);
                }
                if (!extCoords) missingCoords += 1;

                const custArgs = {
                    code: p.code,
                    name: p.name || p.code,
                    contact_number: p.contact_number || null,
                    email: p.email || null,
                    address_raw: p.line1 || null,
                    // Đánh dấu nguồn DMS: nhóm "DMS import" + meta.dms_import (giữ Hạn mức/thanh toán).
                    groups: [{ id: dmsGroupId }],
                    meta: { dms_import: Object.assign({ source: 'dms_backup', imported_at: now }, (p.meta && p.meta.dms_import) || {}) },
                };
                if (addressId) custArgs.address = addressId;
                const cust = await Cust.write(custArgs);

                await this.write(Object.assign({
                    customer: cust.id,
                    customer_type: p.customer_type || null,
                    status: p.status || 'active',
                    delivery_address: p.delivery_address || null,
                    area: p.area || null,
                    contact_name: p.contact_name || null,
                    contact_title: p.contact_title || null,
                }, extCoords ? {
                    lat: extCoords.lat, lng: extCoords.lng,
                    coords_source: extCoords.source, coords_updated_at: now,
                } : {}));
                created += 1;
            } catch (e) {
                errors.push({ row: i + 2, code: p && p.code, message: e.message });
                if (dryRun) preview.push({ row: i + 2, code: p && p.code, name: (p && p.name) || '', status: 'error', message: e.message });
            }
        }
        if (dryRun) {
            const willCreate = preview.filter((r) => r.status === 'create').length;
            return { total: rows.length, dryRun: true, preview, summary: { create: willCreate, skip: skipped, skip_phone: skippedPhone, missing_coords: missingCoords, invalid: preview.filter((r) => r.status === 'invalid').length, error: preview.filter((r) => r.status === 'error').length, unresolved_address: unresolved } };
        }
        return { total: rows.length, created, skipped, dup_phone: skippedPhone, missing_coords: missingCoords, unresolved_address: unresolved, errors };
    }

    /**
     * Phủ toạ độ EXT lên danh sách wh.customer đã join address (ghi đè address_lat/address_lng
     * bằng rt_customer_ext.lat/lng khi có) — để MỌI chỗ đọc `address_lat ?? lat` sẵn có nhận đúng
     * toạ độ per-KH mà không phải sửa từng công thức. Soft-fail: lỗi → giữ nguyên danh sách.
     * (Toạ độ cửa hàng ≠ toạ độ địa chỉ dùng chung — xem lib/points.customerCoords.)
     */
    async overlay_coords(customers) {
        const list = Array.isArray(customers) ? customers : [];
        const ids = list.map((c) => c && c.id).filter((x) => x != null);
        if (!ids.length) return list;
        try {
            const exts = await this.search([['customer', 'IN', ids]], { fields: ['customer', 'lat', 'lng', 'coords_source'], limit: 100000 });
            const by = {};
            for (const e of exts) by[e.customer] = e;
            for (const c of list) {
                const e = by[c.id];
                if (e && e.lat != null && e.lng != null) {
                    c.address_lat = e.lat;
                    c.address_lng = e.lng;
                    c.coords_source = e.coords_source || 'ext';
                }
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.overlay_coords soft-fail — dùng toạ độ address');
        }
        return list;
    }

    /**
     * 4.3 — Rà điểm bán CHƯA CÓ TOẠ ĐỘ (ext KHÔNG có VÀ res.address cũng không): admin biết quy mô.
     * (KH import cũ không lat/lng → App hiện "Trong bán kính · Không xác định", geofence lọt lưới.)
     * @returns {{total: number, rows: {id, code, name}[]}} rows giới hạn 200 (AI-R19)
     */
    async missing_coords(arg) {
        arg = arg || {};
        const limit = Math.min(parseInt(arg.limit, 10) || 200, 200);
        const from = `FROM wh_customer c
                      LEFT JOIN res_address a ON a.id = c.address
                      LEFT JOIN rt_customer_ext e ON e.customer = c.id
                      WHERE (e.lat IS NULL OR e.lng IS NULL)
                        AND (c.address IS NULL OR a.lat IS NULL OR a.lng IS NULL)`;
        const total = await this.pool.query(`SELECT COUNT(*) AS n ${from}`);
        const rows = await this.pool.query({
            text: `SELECT c.id, c.code, c.name ${from} ORDER BY c.code ASC LIMIT $1`,
            values: [limit],
        });
        return { total: Number(total.rows[0].n) || 0, rows: rows.rows };
    }

    /** Tập customer id thiếu toạ độ (cho bộ lọc points coords=missing) — ext ưu tiên, fallback address. */
    async _missing_coords_ids() {
        const r = await this.pool.query(`SELECT c.id FROM wh_customer c
            LEFT JOIN res_address a ON a.id = c.address
            LEFT JOIN rt_customer_ext e ON e.customer = c.id
            WHERE (e.lat IS NULL OR e.lng IS NULL)
              AND (c.address IS NULL OR a.lat IS NULL OR a.lng IS NULL) LIMIT 100000`);
        return r.rows.map((x) => x.id);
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

    /* ===================== Panel chi tiết điểm bán (#19/#20) ===================== */

    /**
     * detail({ customer }) — gộp dữ liệu cho panel chi tiết:
     * wh.customer (trường chung) + res.address (+lat/lng) + rt_customer_ext + nhóm KH +
     * tuyến đang gán (rt.route.line + bt_saleman_route) + N viếng thăm gần nhất (bt.saleman.checkin).
     */
    async detail(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const Cust = this.db.getModel('wh.customer');
        const [c] = await Cust.search([['id', '=', customer]], {
            includes: ['address'],
            fields: ['*', 'address.ward', 'address.district', 'address.province', 'address.line1', 'address.lat', 'address.lng'],
            limit: 1,
        });
        if (!c) throw new Error('Không tìm thấy điểm bán');

        const [ext, groups, routes, visits] = await Promise.all([
            this.first([['customer', '=', customer]]),
            this._customer_groups([customer]),
            this._assigned_routes(customer),
            this._recent_visits(customer, parseInt(arg.visits_limit, 10) || 20),
        ]);

        // Toạ độ per-KH: rt_customer_ext ưu tiên, fallback res.address (dữ liệu cũ).
        const coords = customerCoords(c, ext);

        // Người cập nhật toạ độ — resolve tên hiển thị (soft-fail).
        let coordsUpdatedBy = '';
        if (ext && ext.coords_updated_by != null) {
            try {
                const User = this.db.getModel('user');
                const u = await User.findById(ext.coords_updated_by);
                coordsUpdatedBy = (u && (u.name || u.username)) || String(ext.coords_updated_by);
            } catch (e) {
                coordsUpdatedBy = String(ext.coords_updated_by);
            }
        }

        return {
            customer: {
                id: c.id, code: c.code || '', name: c.name || '', billing_name: c.billing_name || '',
                email: c.email || '', contact_number: c.contact_number || '', address_raw: c.address_raw || '',
                tax_code: c.tax_code || '', notes: c.notes || '', birthday: c.birthday || '',
                lat: coords.lat == null ? '' : coords.lat, lng: coords.lng == null ? '' : coords.lng,
                created_at: c.created_at, updated_at: c.updated_at,
                address: {
                    ward: c.address_ward || '', district: c.address_district || '',
                    province: c.address_province || '', line1: c.address_line1 || '',
                },
            },
            ext: {
                customer_type: (ext && ext.customer_type) || '',
                status: (ext && ext.status) || 'active',
                delivery_address: (ext && ext.delivery_address) || '',
                area: (ext && ext.area) || '',
                contact_name: (ext && ext.contact_name) || '',
                contact_title: (ext && ext.contact_title) || '',
            },
            // BE-5 — khối toạ độ cho panel: giá trị đang dùng + nguồn + ai/khi nào cập nhật.
            coords: {
                lat: coords.lat, lng: coords.lng,
                source: coords.source, // 'sale_gps'|'geocode'|'admin'|'import'|'ext'|'address'|null
                accuracy_m: (ext && ext.coords_accuracy_m) || null,
                updated_at: (ext && ext.coords_updated_at) || null,
                updated_by: coordsUpdatedBy,
            },
            groups: groups[customer] || '',
            routes,
            visits,
        };
    }

    /**
     * BE-5 — Admin sửa tay toạ độ điểm bán (quyền MANAGE). Ghi rt_customer_ext
     * (coords_source='admin') + sys_log CŨ → MỚI. KHÔNG đụng res_address.
     */
    async set_coords(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const lat = Number(arg.lat), lng = Number(arg.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || (lat === 0 && lng === 0)) {
            throw new Error('Toạ độ không hợp lệ');
        }
        const existed = await this.first([['customer', '=', customer]]);
        const data = {
            customer, lat, lng,
            coords_updated_at: new Date(),
            coords_updated_by: this.user ? this.user.id : null,
            coords_source: 'admin',
        };
        if (existed) data.id = existed.id;
        await this.write(data);
        try {
            const SysLog = this.db.getModel('sys.log');
            await SysLog.write({
                username: (this.user && (this.user.username || String(this.user.id))) || 'system',
                category: 'rt.customer.ext',
                action: 'cập nhật toạ độ (admin)',
                objectid: customer,
                info: {
                    old: { lat: existed ? existed.lat : null, lng: existed ? existed.lng : null },
                    new: { lat, lng }, source: 'admin',
                },
            });
        } catch (e) {
            this.log.warn({ err: e.message }, 'set_coords sys_log soft-fail');
        }
        return { customer, lat, lng };
    }

    /**
     * create_full(arg) — THÊM ĐIỂM BÁN LẺ từ web admin (quyền MANAGE). Tái dùng đúng luồng
     * bt.saleman.create_customer (App F4): bắt buộc name/SĐT/ward_id, chặn trùng SĐT,
     * res.address.find_or_create + toạ độ ghi vào rt_customer_ext PER-KH (ưu tiên lat/lng gửi lên
     * = 'admin', fallback geocode Goong = 'geocode' — lỗi geocode KHÔNG chặn tạo). KHÔNG ghi
     * lat/lng vào res_address (bản ghi địa chỉ dùng chung). Tách trường bằng splitCustomerFields.
     * arg { name, contact_number, ward_id, address_raw|line1, lat?, lng?, groups?[],
     *       customer_type?, area?, contact_name?, contact_title?, delivery_address?, notes? }
     * @returns {{id, code, name, lat, lng}}
     */
    async create_full(arg) {
        arg = arg || {};
        if (!arg.name || !String(arg.name).trim()) throw new Error('Thiếu tên điểm bán');
        if (!arg.contact_number || !String(arg.contact_number).trim()) throw new Error('Thiếu số điện thoại');
        if (!arg.ward_id) throw new Error('Thiếu phường/xã — điểm bán phải gắn địa chỉ hành chính (theo core res.address)');

        const Cust = this.db.getModel('wh.customer');
        const phone = String(arg.contact_number).trim();
        const dup = await Cust.first([['contact_number', '=', phone]]);
        if (dup) throw new Error(`Số điện thoại đã tồn tại ở KH: ${dup.code} - ${dup.name}`);

        // Địa chỉ hành chính từ ward_id (KHÔNG ghi lat/lng vào đây — dùng chung nhiều KH).
        const coords = await resolveCoords(this.db, arg, { log: this.log, geocoder: this._geocoder });
        const Address = this.db.getModel('res.address');
        const addr = await Address.find_or_create({ ward_id: arg.ward_id, line1: arg.line1 || arg.address_raw || '' });

        const { general, ext } = splitCustomerFields(arg);
        const custArgs = Object.assign({}, general, { contact_number: phone, address: addr.id });
        if (Array.isArray(arg.groups) && arg.groups.length) {
            custArgs.groups = arg.groups.map((g) => (g && typeof g === 'object' ? { id: g.id } : { id: g }));
        }
        const rec = await Cust.write(custArgs);
        const full = rec.code ? rec : await Cust.findById(rec.id);

        // Hồ sơ đi tuyến: LUÔN khởi tạo active (ngừng hoạt động đi qua set_status, không qua đây).
        // Toạ độ per-KH: gửi tay từ form = 'admin'; suy từ geocode = 'geocode'.
        const extData = Object.assign({}, ext, { customer: full.id, status: 'active' });
        if (coords.lat != null && coords.lng != null) {
            extData.lat = coords.lat;
            extData.lng = coords.lng;
            extData.coords_source = coords.geocoded ? 'geocode' : 'admin';
            extData.coords_updated_at = new Date();
            extData.coords_updated_by = this.user ? this.user.id : null;
        }
        await this.write(extData);
        return { id: full.id, code: full.code, name: full.name, lat: coords.lat, lng: coords.lng };
    }

    /**
     * save_full(arg) — sửa trực tiếp (quyền MANAGE), ghi ĐÚNG NƠI theo field:
     * trường chung → wh.customer.write; trường đi tuyến → rt_customer_ext (upsert). sys_log tự audit.
     * Chặn trùng SĐT (contact_number) với KH khác.
     */
    async save_full(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const { general, ext } = splitCustomerFields(arg);

        // Chặn trùng SĐT (trừ chính nó).
        if (general.contact_number) {
            const Cust = this.db.getModel('wh.customer');
            const dup = await Cust.first([['contact_number', '=', general.contact_number], ['id', '<>', customer]]);
            if (dup) throw new Error(`Trùng SĐT với điểm bán: ${dup.code || ''} ${dup.name || ''}`.trim());
        }

        // Trường chung → wh.customer (chỉ khi có field gửi lên).
        if (Object.keys(general).length) {
            const Cust = this.db.getModel('wh.customer');
            await Cust.write(Object.assign({ id: customer }, general));
        }

        // Trường đi tuyến → rt_customer_ext (upsert, chỉ ghi đè field gửi lên).
        if (Object.keys(ext).length) {
            const existing = await this.first([['customer', '=', customer]]);
            const data = Object.assign({ customer, status: 'active' }, existing || {}, ext, { customer });
            if (existing) data.id = existing.id;
            await this.write(data);
        }
        return { customer };
    }

    /**
     * set_status({ customer, status }) — Ngừng hoạt động / Kích hoạt lại điểm bán (quyền MANAGE).
     * KHÔNG có xóa cứng KH — wh.customer bị 15+ bảng tham chiếu (công nợ/đơn/loyalty/báo cáo...).
     * - inactive: TỰ GỠ KHỎI TUYẾN bằng CỜ rt_route_line.active=false (không xóa cứng dòng tuyến)
     *   + ghi rt_tombstone để App gỡ điểm qua sync_delta.deleted (App hiện xử lý gỡ qua tombstone;
     *   delta cũng đẩy kèm line active=false cho client đọc cờ). Bridge bt_saleman_route rebuild
     *   qua rt.route.line.write(route). today_route lọc active=true → KH biến khỏi App ngay.
     * - active: KHÔNG tự bật lại dòng tuyến cũ (tránh KH bất ngờ hiện lại trong tuyến của sale)
     *   — admin gán lại thủ công; thêm lại tuyến cũ sẽ TÁI DÙNG dòng inactive (rt.route.line.write).
     * sys_log tự audit qua this.write (đổi trường status).
     */
    async set_status(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const status = arg.status;
        if (status !== 'active' && status !== 'inactive') {
            throw new Error('Trạng thái không hợp lệ (chỉ nhận active | inactive)');
        }
        const existing = await this.first([['customer', '=', customer]]);
        const data = { customer, status };
        if (existing) data.id = existing.id;
        await this.write(data);

        let lines_deactivated = 0;
        if (status === 'inactive') {
            const Line = this.db.getModel('rt.route.line');
            const Tomb = this.db.getModel('rt.tombstone');
            const at = new Date();
            const lines = await Line.search([['customer', '=', customer], ['active', '=', true]]);
            for (const l of lines) {
                // route truyền kèm để rt.route.line.write rebuild bridge bt_saleman_route.
                await Line.write({ id: l.id, route: l.route, active: false });
                await Tomb.write({ model: 'rt.route.line', ref_id: l.id, route: l.route, at });
                lines_deactivated += 1;
            }
        }
        return { customer, status, lines_deactivated };
    }

    /**
     * history({ customer }) — tab Lịch sử: đọc sys_log của wh.customer (objectid=customer) +
     * rt_customer_ext (objectid=ext.id), tái dựng cũ→mới qua chuỗi snapshot. Làm giàu: nếu thay đổi
     * đến từ yêu cầu sửa của sale (approved rt.customer.draft, license_data.edit_for=customer) → kèm người gửi.
     */
    async history(arg) {
        arg = arg || {};
        const customer = parseInt(arg.customer, 10);
        if (!customer) throw new Error('Thiếu điểm bán');
        const Log = this.db.getModel('sys.log');
        const ext = await this.first([['customer', '=', customer]]);

        const queries = [Log.search([['category', '=', 'wh.customer'], ['objectid', '=', customer]], { orderBy: 'created_at ASC', limit: 500 })];
        if (ext) queries.push(Log.search([['category', '=', 'rt.customer.ext'], ['objectid', '=', ext.id]], { orderBy: 'created_at ASC', limit: 500 }));
        const logSets = await Promise.all(queries);
        const logs = [].concat(...logSets).sort((a, b) => new Date(a.created_at) - new Date(b.created_at));

        const edits = await this._edit_requests(customer);
        return { rows: buildHistoryRows(logs, edits) };
    }

    /** Yêu cầu SỬA của sale đã duyệt (cho enrichment người gửi). Soft-fail. */
    async _edit_requests(customer) {
        try {
            const Draft = this.db.getModel('rt.customer.draft');
            const drafts = await Draft.search([['created_customer', '=', customer], ['status', '=', 1]], { limit: 200 });
            const editDrafts = drafts.filter((d) => d.license_data && d.license_data.edit_for);
            if (!editDrafts.length) return [];
            const userIds = [...new Set([].concat(...editDrafts.map((d) => [d.approver, d.saleman])).filter((x) => x != null))];
            const User = this.db.getModel('user');
            const users = await User.search([['id', 'IN', userIds]], { fields: ['id', 'username', 'name'], limit: 1000 });
            const byId = {};
            for (const u of users) byId[u.id] = u;
            return editDrafts.map((d) => ({
                approver: (byId[d.approver] && byId[d.approver].username) || '',
                saleman_name: (byId[d.saleman] && (byId[d.saleman].name || byId[d.saleman].username)) || '',
                approved_at: d.updated_at,
            }));
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.history yêu cầu sửa soft-fail');
            return [];
        }
    }

    /**
     * Tuyến đang gán cho KH: rt.route.line (mã/tên tuyến DMS) + bt_saleman_route (NV + thứ pilot). Soft-fail.
     * @returns {{code,name,staff,day_of_week}[]}
     */
    async _assigned_routes(customer) {
        const out = [];
        try {
            const Line = this.db.getModel('rt.route.line');
            const lines = await Line.search([['customer', '=', customer]], {
                includes: ['route'], fields: ['*', 'route.code', 'route.name'], limit: 1000,
            });
            for (const l of lines) {
                if (!l.route_code) continue;
                out.push({ code: l.route_code, name: l.route_name || '', staff: '', day_of_week: null });
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.detail tuyến (rt.route.line) soft-fail');
        }
        try {
            const Sroute = this.db.getModel('bt.saleman.route');
            const srs = await Sroute.search([['customer_id', '=', customer]], {
                includes: ['saleman_id'], fields: ['*', 'saleman_id.name'], orderBy: 'day_of_week ASC', limit: 1000,
            });
            for (const s of srs) {
                out.push({ code: s.external_id || '', name: '', staff: s.saleman_id_name || '', day_of_week: s.day_of_week });
            }
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.detail tuyến (bt_saleman_route) soft-fail');
        }
        return out;
    }

    /** N viếng thăm gần nhất (bt.saleman.checkin) theo KH: giờ + NV + loại. Soft-fail. */
    async _recent_visits(customer, limit) {
        try {
            const Checkin = this.db.getModel('bt.saleman.checkin');
            const rows = await Checkin.search([['customer_id', '=', customer]], {
                includes: ['saleman_id'], fields: ['*', 'saleman_id.name'],
                orderBy: 'checkin_at DESC', limit: Math.min(limit || 20, 200),
            });
            return rows.map((r) => ({
                checkin_at: r.checkin_at, staff: r.saleman_id_name || '',
                checkin_type: r.checkin_type || '', note: r.note || '',
            }));
        } catch (e) {
            this.log.warn({ err: e.message }, 'rt.customer.ext.detail viếng thăm soft-fail');
            return [];
        }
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
        // 4.3 — chỉ báo "Chưa có toạ độ": lọc theo tập id thiếu lat/lng trên res.address.
        if (arg.coords === 'missing') {
            const ids = await this._missing_coords_ids();
            if (!ids.length) return { rows: [], total: 0, limit, offset };
            domains.push(['id', 'IN', ids]);
        }
        // Lọc trạng thái hoạt động — MẶC ĐỊNH chỉ hiện đang hoạt động (KH không có ext = active).
        const status = (arg.status === 'all' || arg.status === 'inactive') ? arg.status : 'active';
        if (status !== 'all') {
            const inactiveIds = await this._inactive_customer_ids();
            if (status === 'inactive') {
                if (!inactiveIds.length) return { rows: [], total: 0, limit, offset };
                domains.push(['id', 'IN', inactiveIds]);
            } else if (inactiveIds.length) {
                domains.push('!', ['id', 'IN', inactiveIds]);
            }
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

    /** Tập customer id có hồ sơ ext status='inactive' (KH không có ext = active mặc định). */
    async _inactive_customer_ids() {
        const rows = await this.search([['status', '=', 'inactive']], { fields: ['customer'], limit: 100000 });
        return [...new Set(rows.map((r) => r.customer).filter((x) => x != null))];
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
