const core = require('template-core');
const { DATATYPES, Model } = core.models;
const auth = require('../auth');
const moment = require('moment');
const { haversineMeters, isWithinRadius } = require('../lib/geo');
const { isValidStep, missingRequiredSteps, toJsonObject, toJsonArray, normalizeVnpostStockCheck } = require('../lib/visit');
const { computeDurationMinutes } = require('../lib/time');
const { buildRules, requiredStepsFor } = require('../lib/settings');
const { normalizePosType } = require('../lib/points');
const { assertCheckinPhoto } = require('../lib/checkin_photo');
const required = true;

/**
 * rt.visit — Lượt viếng thăm tại điểm bán. status: 0 mở · 1 đang thực hiện · 2 hoàn tất · 9 huỷ.
 * Idempotent theo client_uuid (unique). API open/save_step/close/list bổ sung ở E-BE-4.
 */
class RtVisit extends Model {
    constructor(db) {
        super('rt_visit', {
            id: { pk: true, datatype: DATATYPES.SERIAL, label: 'ID' },
            client_uuid: { datatype: DATATYPES.STRING, unique: true, required, label: 'Client UUID' },
            saleman: { datatype: DATATYPES.INTEGER, required, label: 'Nhân viên', relationship: { model: 'user' } },
            customer: { datatype: DATATYPES.INTEGER, required, label: 'Điểm bán', relationship: { model: 'wh.customer' } },
            route_line: { datatype: DATATYPES.INTEGER, label: 'Dòng tuyến', relationship: { model: 'rt.route.line', ondelete: 'SET NULL' } },
            status: { datatype: DATATYPES.INTEGER, required, default: '0', label: 'Trạng thái' },
            is_offroute: { datatype: DATATYPES.BOOLEAN, required, default: 'false', label: 'Ngoại tuyến' },
            checkin_lat: { datatype: DATATYPES.FLOAT, label: 'Check-in Lat' },
            checkin_lng: { datatype: DATATYPES.FLOAT, label: 'Check-in Lng' },
            checkin_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ check-in' },
            checkin_distance_m: { datatype: DATATYPES.FLOAT, label: 'Khoảng cách check-in (m)' },
            checkin_photo: { datatype: DATATYPES.STRING, label: 'Ảnh check-in' },
            // 64A.3 — 'normal' | 'store_closed' (điểm bán đóng cửa — vẫn tính độ phủ)
            // 64F   — | 'auto_closed' (hệ thống tự đóng lượt bỏ quên quá N giờ — vẫn tính đã thăm)
            outcome: { datatype: DATATYPES.STRING, label: 'Kết cục viếng thăm' },
            photo_taken_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Thời điểm chụp ảnh check-in' },
            checkout_lat: { datatype: DATATYPES.FLOAT, label: 'Check-out Lat' },
            checkout_lng: { datatype: DATATYPES.FLOAT, label: 'Check-out Lng' },
            checkout_at: { datatype: DATATYPES.TIMESTAMPTZ, label: 'Giờ check-out' },
            duration_minutes: { datatype: DATATYPES.INTEGER, label: 'Thời lượng (phút)' },
            meta: { datatype: DATATYPES.JSONB, label: 'Meta' },
        }, db);
    }

    get STATUS() {
        return { OPEN: 0, IN_PROGRESS: 1, DONE: 2, CANCELED: 9 };
    }

    permissions() {
        return {
            read: auth.VIEW.id,
            write: auth.MANAGE,
            open: auth.MOBILE,
            save_step: auth.MOBILE,
            close: auth.MOBILE,
            list: auth.MOBILE, // App (sale) tự xem lịch sử của mình; list() đã lọc theo this.user.id
        };
    }

    /** 2D — loại điểm bán của KH (rt_customer_ext.pos_type); thiếu ext/model/lỗi → 'btnet'. */
    async _customer_pos_type(customerId) {
        try {
            const ext = await this.db.getModel('rt.customer.ext').first([['customer', '=', customerId]], { fields: ['pos_type'] });
            return normalizePosType(ext && ext.pos_type);
        } catch (e) {
            return 'btnet';
        }
    }

    async _rules() {
        const Setting = this.db.getModel('res.setting');
        const rows = await Setting.search([['category', '=', 'route']]);
        const raw = {};
        for (const s of rows) raw[s.id] = s._value;
        return buildRules(raw);
    }

    async _customer_latlng(customerId) {
        const Cust = this.db.getModel('wh.customer');
        const rows = await Cust.search([['id', '=', customerId]], {
            includes: ['address'],
            fields: ['*', 'address.lat', 'address.lng'],
        });
        const c = rows[0];
        if (!c) return { lat: null, lng: null };
        // Toạ độ per-KH (rt_customer_ext) ưu tiên, fallback res.address (dữ liệu cũ).
        try {
            await this.db.getModel('rt.customer.ext').overlay_coords(rows);
        } catch (e) { /* thiếu model → dùng address */ }
        return { lat: c.address_lat ?? null, lng: c.address_lng ?? null };
    }

    /**
     * Ghi vị trí check-in của sale thành TOẠ ĐỘ MỚI của điểm bán — vào rt_customer_ext (per-KH).
     * KHÔNG ghi res_address: find_or_create tái sử dụng bản ghi địa chỉ (nhiều KH cùng ward+line1
     * dùng chung 1 res_address) → ghi vào đó là đè toạ độ cả loạt KH khác.
     * Dùng ở "pha thu thập toạ độ" (bán kính = không giới hạn): sale đi 1 vòng, check-in để lấy/hiệu
     * chỉnh toạ độ, sau đó admin đặt lại bán kính để khoá. Ghi THẲNG (không qua duyệt) vì GPS thực địa.
     * Best-effort: thiếu GPS → bỏ qua, trả { updated:false, reason }.
     */
    async _capture_customer_latlng(customerId, lat, lng) {
        if (lat == null || lng == null || Number.isNaN(Number(lat)) || Number.isNaN(Number(lng))) {
            return { updated: false, reason: 'no_gps' };
        }
        const Ext = this.db.getModel('rt.customer.ext');
        await Ext.upsert_by_customer(customerId, {
            lat: Number(lat),
            lng: Number(lng),
            coords_updated_at: new Date(),
            coords_updated_by: this.user ? this.user.id : null,
            coords_source: 'sale_gps',
            coords_untrusted: false, // GPS thực địa → bỏ cờ "không đáng tin"
        });
        return { updated: true, customer: customerId };
    }

    async _by_uuid(clientUuid) {
        const rows = await this.search([['client_uuid', '=', clientUuid]]);
        return rows[0] || null;
    }

    /**
     * §4.1 — Mở viếng thăm (check-in). Server kiểm bán kính. Idempotent theo client_uuid.
     * Body: { client_uuid, customer, route_line, lat, lng, photo_id, at, is_offroute }
     */
    async open(arg) {
        arg = arg || {};
        if (!arg.client_uuid) throw new Error('Thiếu client_uuid');
        const rules = await this._rules();
        const existed = await this._by_uuid(arg.client_uuid);
        if (existed) {
            return {
                id: existed.id,
                status: existed.status,
                in_radius: rules.checkin_radius_unlimited ? true : isWithinRadius(existed.checkin_distance_m, rules.checkin_radius_m),
                distance_m: existed.checkin_distance_m,
                required_steps: rules.required_steps,
            };
        }
        // 64A.4 — CHẶN CỨNG: phải check-out (hoặc báo đóng cửa) điểm đang mở trước khi mở
        // điểm mới. Đặt SAU bước idempotent: retry cùng client_uuid trả visit cũ ở trên,
        // KHÔNG coi là vi phạm. Kèm details để App điều hướng về điểm đang mở.
        let openVisit = (await this.search(
            [['saleman', '=', this.user.id], ['status', '=', this.STATUS.IN_PROGRESS]],
            { limit: 1 }
        ))[0];
        // 64F — lượt BỎ QUÊN treo quá rules.visit_stale_hours giờ (mặc định 12; 0 = tắt):
        // TỰ ĐÓNG outcome='auto_closed' rồi cho open mới đi qua — sale quên check-out hôm trước
        // không kẹt cả tuyến hôm nay. checkout_at = thời điểm xử lý, không có toạ độ check-out;
        // duration = từ check-in tới lúc tự đóng. Lượt tươi (≤ N giờ) giữ nguyên chặn cứng
        // 64A + structured 64C bên dưới (chống thăm 2 điểm cùng lúc).
        if (openVisit && rules.visit_stale_hours > 0) {
            const nowAt = arg.at || new Date();
            const openMinutes = computeDurationMinutes(openVisit.checkin_at, nowAt);
            if (openMinutes > rules.visit_stale_hours * 60) {
                await this.write({
                    id: openVisit.id,
                    status: this.STATUS.DONE,
                    checkout_at: nowAt,
                    duration_minutes: openMinutes,
                    outcome: 'auto_closed',
                });
                openVisit = null;
            }
        }
        if (openVisit) {
            let openName = String(openVisit.customer || '');
            try {
                const Cust = this.db.getModel('wh.customer');
                const oc = await Cust.findById(openVisit.customer);
                if (oc) openName = oc.name || oc.code || openName;
            } catch (e) { /* không resolve được tên → dùng id, vẫn chặn */ }
            const err = new Error(`Cần check-out điểm "${openName}" trước khi viếng thăm điểm mới.`);
            // 64B-BE — STRUCTURED để App máy-đọc (v1_adapter trải details lên top-level):
            // App cài lại máy (mất DB local) vẫn điều hướng được về lượt treo thay vì kẹt
            // ở snackbar. Giữ 2 khoá cũ 64A (open_visit_id/open_customer_name) cho tương thích.
            err.details = {
                error_code: 'visit_in_progress',
                open_visit: {
                    id: openVisit.id,
                    customer: openVisit.customer,
                    customer_name: openName,
                    opened_at: openVisit.checkin_at || null,
                },
                open_visit_id: openVisit.id,
                open_customer_name: openName,
            };
            throw err;
        }
        // QD-09 — bước check-in trong luồng ép ảnh mới (camera, chống ảnh cũ); cấu hình từ rules
        assertCheckinPhoto(
            { required: rules.checkin_photo_required, maxAgeSec: rules.checkin_photo_max_age_sec },
            { photo_id: arg.photo_id, photo_taken_at: arg.photo_taken_at, at: arg.at }
        );
        const isOffroute = arg.is_offroute === true;
        const cust = await this._customer_latlng(arg.customer);
        const distance = haversineMeters(arg.lat, arg.lng, cust.lat, cust.lng);
        // Bán kính "không giới hạn" (admin để trống/0) → coi như luôn trong bán kính, bỏ geofence.
        const inRadius = rules.checkin_radius_unlimited ? true : isWithinRadius(distance, rules.checkin_radius_m);
        // KH chưa có toạ độ → distance null → KHÔNG áp bán kính (cho check-in qua),
        // nhất quán với bt.saleman/checkin (chỉ ghi distance_m=null, không chặn). Geofence chỉ áp khi đo được.
        if (!isOffroute && !rules.checkin_radius_unlimited && distance != null && !inRadius) {
            throw new Error(`Ngoài bán kính cho phép (${distance}m > ${rules.checkin_radius_m}m)`);
        }
        const rec = await this.write({
            client_uuid: arg.client_uuid,
            saleman: this.user.id,
            customer: arg.customer,
            route_line: arg.route_line || null,
            status: this.STATUS.IN_PROGRESS,
            is_offroute: isOffroute,
            checkin_lat: arg.lat,
            checkin_lng: arg.lng,
            checkin_at: arg.at || new Date(),
            checkin_distance_m: distance,
            checkin_photo: arg.photo_id,
            photo_taken_at: arg.photo_taken_at || null,
        });
        // 77 (11/09) — open CHÍNH LÀ hành động check-in (ảnh QĐ-09, toạ độ, giờ) → BE tự ghi bước `checkin`,
        // không lệ thuộc request save_step(checkin) rời của App (đi qua outbox, có thể lỗi/thứ tự sai/
        // không gửi lại khi khôi phục lượt 64C) → close không còn nổ "Thiếu bước bắt buộc: checkin".
        // Idempotent: retry open cùng client_uuid đã trả sớm ở trên; App gửi save_step(checkin) sau đó → upsert.
        await this._ensure_checkin_step(rec.id, { photo_id: arg.photo_id, at: rec.checkin_at || arg.at || new Date() });
        // QD-16 (R-BE-9.1) — Bridge: giữ MỘT nguồn bt_saleman_checkin cho K5/checkin_today/dashboard
        await this._bridge_checkin(arg, distance);
        // PHA THU THẬP TOẠ ĐỘ: chỉ khi bán kính = KHÔNG GIỚI HẠN, ghi vị trí check-in thành toạ độ mới
        // của điểm bán. Có giới hạn (đã khoá) → KHÔNG đụng toạ độ. Best-effort, không chặn check-in.
        let locationCaptured = false;
        if (rules.checkin_radius_unlimited) {
            try {
                const cap = await this._capture_customer_latlng(arg.customer, arg.lat, arg.lng);
                locationCaptured = !!cap.updated;
            } catch (e) {
                if (this.log) this.log.warn({ err: e.message }, 'capture customer latlng fail');
            }
        }
        // Cache địa chỉ check-in (reverse-geocode Goong) vào meta để báo cáo khỏi geocode lại.
        // Best-effort: không có key/lỗi → bỏ qua, KHÔNG chặn check-in.
        const checkinAddress = await this._reverse_checkin_address(arg.lat, arg.lng);
        if (checkinAddress) {
            try {
                await this.write({ id: rec.id, meta: Object.assign({}, rec.meta, { checkin_address: checkinAddress }) });
            } catch (e) {
                if (this.log) this.log.warn({ err: e.message }, 'cache checkin_address fail');
            }
        }
        return {
            id: rec.id,
            status: this.STATUS.IN_PROGRESS,
            in_radius: inRadius,
            distance_m: distance,
            required_steps: rules.required_steps,
            location_captured: locationCaptured, // true = đã ghi vị trí này thành toạ độ mới của điểm bán
        };
    }

    /**
     * Reverse-geocode toạ độ check-in → địa chỉ chữ (Goong). Best-effort:
     * không có goong.api_key (mặc định '-') hoặc lỗi → null (caller bỏ qua).
     * Tái dùng GeocodingService dùng chung (giống bt.saleman._resolve_customer_coords).
     */
    async _reverse_checkin_address(lat, lng) {
        if (lat == null || lng == null) return null;
        try {
            const Setting = this.db.getModel('res.setting');
            const apiKey = await Setting.readStr('goong.api_key');
            if (!apiKey || apiKey === '-') return null;
            const GeocodingService = require('../../transport/lib/geocoding');
            const geo = new GeocodingService(apiKey);
            return await geo.reverseGeocode(lat, lng);
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'reverse geocode checkin fail');
            return null;
        }
    }

    /**
     * QD-16 (R-BE-9.1) — Bridge viếng thăm → check-in điểm bán.
     * Ghi 1 bản ghi bt_saleman_checkin (cùng client_uuid với visit) để K5/checkin_today/dashboard
     * giữ MỘT nguồn. Idempotent theo client_uuid; K5 đếm DISTINCT customer nên không double-count.
     * Best-effort: lỗi bridge → log, KHÔNG chặn mở viếng thăm (visit là bản ghi chính).
     */
    async _bridge_checkin(arg, distance) {
        try {
            const Checkin = this.db.getModel('bt.saleman.checkin');
            if (arg.client_uuid) {
                const existed = await Checkin.first([['client_uuid', '=', arg.client_uuid]]);
                if (existed) return existed;
            }
            const checkin_type = arg.checkin_type === 'vnpost_xa' ? 'vnpost_xa' : 'customer';
            return await Checkin.write({
                saleman_id: this.user.id,
                customer_id: arg.customer,
                lat: arg.lat,
                lng: arg.lng,
                accuracy_m: arg.accuracy,
                distance_m: distance,
                checkin_type,
                note: arg.note || null,
                photo_id: arg.photo_id || null,
                photo_taken_at: arg.photo_taken_at || null,
                client_uuid: arg.client_uuid || null,
                checkin_at: arg.at || new Date(),
                synced_at: new Date(),
            });
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message }, 'bridge visit→bt_saleman_checkin failed');
            return null;
        }
    }

    /**
     * 77 — Bảo đảm có bản ghi step `checkin` cho visit (upsert theo visit+step, không tạo trùng).
     * payload {} + saved_at = giờ check-in; photos = [photo_id] nếu có. Best-effort: lỗi → log, KHÔNG
     * chặn open (close vẫn qua nhờ Việc 2 coi checkin đạt khi lượt đã mở hợp lệ).
     */
    async _ensure_checkin_step(visitId, { photo_id, at } = {}) {
        return this._ensure_step(visitId, 'checkin', { photo_id, at, source: 'open' });
    }

    /** 77/78 — upsert step hệ thống (checkin do open, checkout do close): đã có → giữ; lỗi → log, không chặn. */
    async _ensure_step(visitId, step, { photo_id, at, source } = {}) {
        try {
            const Step = this.db.getModel('rt.visit.step');
            const existing = await Step.first([['visit', '=', visitId], ['step', '=', step]]);
            if (existing) return existing;
            return await Step.write({
                visit: visitId,
                step,
                payload: JSON.stringify({ saved_at: at ? new Date(at).toISOString() : new Date().toISOString(), source }),
                photos: JSON.stringify(photo_id ? [photo_id] : []),
            });
        } catch (e) {
            if (this.log) this.log.warn({ err: e.message, visit: visitId, step }, `ghi step ${step} thất bại (bỏ qua)`);
            return null;
        }
    }

    /**
     * §4.2 — Lưu dữ liệu một bước (gọi nhiều lần, IDEMPOTENT theo (visit, step): đã có → cập nhật
     * payload/photos, trả {ok:true}; App gửi lại bước khi mất mạng an toàn). Body: { visit, step, payload, photo_ids }
     * 77 — chỉ chính sale chủ visit được ghi bước (App close/save bằng server id).
     */
    async save_step(arg) {
        arg = arg || {};
        if (!isValidStep(arg.step)) throw new Error(`Bước "${arg.step}" không hợp lệ`);
        const Step = this.db.getModel('rt.visit.step');
        const existing = await Step.first([['visit', '=', arg.visit], ['step', '=', arg.step]]);
        // Chuẩn hoá về JSON đúng kiểu trước khi ghi cột JSONB (chống "invalid input syntax for type json"
        // khi App gửi chuỗi thay vì object/array). Log lại để chẩn đoán nếu App gửi sai shape.
        if (this.log && (typeof arg.payload === 'string' || typeof arg.photo_ids === 'string')) {
            this.log.warn({ step: arg.step, payload_type: typeof arg.payload, photo_ids_type: typeof arg.photo_ids },
                'save_step nhận payload/photo_ids dạng chuỗi — đã chuẩn hoá (App nên gửi object/array theo contract §4.2)');
        }
        // Core _write KHÔNG serialize JSONB → mảng JS bị node-pg gửi dạng Postgres array '{...}'
        // gây "invalid input syntax for type json". Stringify trước khi ghi (giống rt.route.line.weekdays).
        // C3 5A — kiểm tồn VNPOST (payload.kind='vnpost'): chuẩn hoá số + diff, giữ snapshot system_qty App gửi.
        const payload = arg.step === 'stock_check' ? normalizeVnpostStockCheck(arg.payload) : toJsonObject(arg.payload);
        const data = {
            visit: arg.visit,
            step: arg.step,
            payload: JSON.stringify(payload),
            photos: JSON.stringify(toJsonArray(arg.photo_ids)),
        };
        if (existing) data.id = existing.id;
        await Step.write(data);
        return { ok: true };
    }

    /**
     * §4.3 — Đóng viếng thăm. Kiểm đủ required_steps. Tính duration.
     * Body: { visit, lat, lng, at, outcome? }
     * 64A.3 — outcome='store_closed' (điểm bán đóng cửa): BỎ QUA bước bắt buộc và thời gian
     * tối thiểu (cửa đóng thì không có tồn/đơn/trưng bày là đúng), nhưng BẮT BUỘC có ảnh
     * check-in làm bằng chứng đã đến. Visit vẫn DONE → VẪN TÍNH độ phủ.
     * 64E — Idempotent: visit đã DONE → trả ok theo trạng thái đã lưu (already_closed=true).
     */
    async close(arg) {
        arg = arg || {};
        const visit = await this.findById(arg.visit);
        if (!visit) {
            throw new Error('Không tìm thấy lượt viếng thăm');
        }
        // 64B-BE.3 — App có thể close bằng SERVER ID (lấy từ open_visit của bootstrap /
        // lỗi chặn open, không cần client_uuid gốc) → phải kiểm quyền: CHỈ chính sale
        // chủ visit được đóng, sale khác bị từ chối.
        if (this.user && Number(visit.saleman) !== Number(this.user.id)) {
            throw new Error('Không có quyền: lượt viếng thăm thuộc sale khác');
        }
        // 64E — Idempotent: App (64C) gửi lại close cho visit ĐÃ đóng → trả trạng thái đã lưu,
        // KHÔNG ghi đè checkout_at/duration/outcome, KHÔNG kiểm bước lại (tránh nổ "Thiếu bước
        // bắt buộc" khi lần đầu đóng bằng store_closed rồi lần sau gửi lại).
        if (Number(visit.status) === this.STATUS.DONE) {
            return {
                id: visit.id,
                status: this.STATUS.DONE,
                duration_minutes: visit.duration_minutes,
                outcome: visit.outcome || 'normal',
                already_closed: true,
            };
        }
        if (Number(visit.status) === this.STATUS.CANCELED) {
            throw new Error('Lượt viếng thăm đã hủy, không thể check-out');
        }
        const rules = await this._rules();
        const storeClosed = arg.outcome === 'store_closed';
        if (storeClosed) {
            if (!visit.checkin_photo) {
                throw new Error('Cần ảnh check-in làm bằng chứng đã đến điểm trước khi báo đóng cửa');
            }
        } else {
            const Step = this.db.getModel('rt.visit.step');
            const steps = await Step.search([['visit', '=', arg.visit]]);
            const savedSteps = [...new Set(steps.map((s) => s.step))];
            // 2D — bước bắt buộc THEO LOẠI điểm bán (pos_type của KH): bước chỉ áp BTNET không
            // được chặn check-out của điểm VNPOST và ngược lại. Rules cũ (không visit_steps) → như cũ.
            const posType = await this._customer_pos_type(visit.customer);
            const requiredSteps = requiredStepsFor(rules.visit_steps, posType, rules.required_steps);
            // 77 — bước `checkin` coi là ĐÃ ĐẠT khi lượt đã mở hợp lệ (IN_PROGRESS + có ảnh check-in hoặc
            // checkin_at): open chính là check-in. Lượt mở TRƯỚC deploy (chưa có step checkin tự ghi) vẫn đóng được.
            if (visit.checkin_photo || visit.checkin_at) savedSteps.push('checkin');
            // 78 (24/09) — bước `checkout` CHÍNH LÀ hành động close → luôn coi là đạt. App cũ (store 1.0.20) gửi
            // save_step(checkout) và close không theo chuỗi: save_step lỗi tạm → close bị từ chối vĩnh viễn → lượt
            // treo, chặn mọi open sau. Bước nghiệp vụ (stock_check/display_photo/note/order) vẫn kiểm như cũ.
            savedSteps.push('checkout');
            const missing = missingRequiredSteps(requiredSteps, savedSteps);
            if (missing.length) {
                // 77 — structured cho App tự xếp lại bước (v1_adapter trải details lên top-level; message giữ nguyên cho App cũ).
                const err = new Error(`Thiếu bước bắt buộc: ${missing.join(', ')}`);
                err.details = { error_code: 'missing_steps', missing_steps: missing };
                throw err;
            }
        }
        const at = arg.at || new Date();
        const duration = computeDurationMinutes(visit.checkin_at, at);
        // #12B — ép thời gian tối thiểu tại điểm. block: chặn (không đóng). warn: vẫn đóng + đính cảnh báo.
        // Lượt đóng cửa KHÔNG áp thời gian tối thiểu (đến nơi thấy đóng là đi luôn).
        const min = storeClosed ? 0 : (rules.min_minutes_at_point || 0);
        const enforce = rules.min_visit_enforce || 'warn';
        let underMin = false;
        if (min > 0 && duration < min) {
            if (enforce === 'block') {
                throw new Error(`Chưa đủ thời gian tối thiểu tại điểm (${duration}/${min} phút). Vui lòng ở lại đủ thời gian rồi check-out.`);
            }
            underMin = true;
        }
        const rec = await this.write({
            id: visit.id,
            status: this.STATUS.DONE,
            checkout_lat: arg.lat,
            checkout_lng: arg.lng,
            checkout_at: at,
            duration_minutes: duration,
            outcome: storeClosed ? 'store_closed' : 'normal',
        });
        // 78 — đối xứng với 77 (open ghi checkin): close tự ghi step `checkout` (best-effort) để lịch sử bước/báo cáo
        // không thiếu; App gửi save_step(checkout) sau đó → upsert, không lỗi.
        await this._ensure_step(visit.id, 'checkout', { at, source: 'close' });
        return {
            id: rec.id,
            status: this.STATUS.DONE,
            duration_minutes: duration,
            outcome: storeClosed ? 'store_closed' : 'normal',
            ...(underMin ? { warning: 'under_min', min_minutes: min } : {}),
        };
    }

    /**
     * §4.4 — Lịch sử viếng thăm trong ngày của sale. Body: { date: 'YYYY-MM-DD' }
     */
    async list(arg) {
        arg = arg || {};
        const domains = [['saleman', '=', this.user.id]];
        if (arg.date) {
            const start = moment(arg.date).startOf('day').toDate();
            const end = moment(arg.date).endOf('day').toDate();
            domains.push(['checkin_at', '>=', start], ['checkin_at', '<=', end]);
        }
        return this.search(domains, { orderBy: 'checkin_at DESC' });
    }
}

module.exports = RtVisit;
