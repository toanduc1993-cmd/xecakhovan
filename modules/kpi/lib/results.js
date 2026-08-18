/**
 * lib/results.js — Gom assignment + actual theo kỳ rồi tính % đạt (sau khi rút gọn).
 * Tầng DB-aware duy nhất của phần kết quả: lắp ráp dữ liệu cho kpi_eval (thuần),
 * phục vụ màn ④ (lưới nhập + preview) và màn ⑤ (theo dõi % thực đạt).
 *
 * Đã bỏ: summarize/điểm tổng/xếp hạng theo điểm, điều kiện, thang xếp loại.
 */
const moment = require('moment');
const kpi_eval = require('./kpi_eval');
const auto_metrics = require('./auto_metrics');
const roles = require('./roles');

/**
 * Khoảng ngày xem báo cáo. Mặc định = trọn tháng của `period`. Nếu truyền from/to hợp lệ
 * (YYYY-MM-DD) → dùng khoảng đó (from 00:00:00 → to 23:59:59). Chỉ tiêu (target) vẫn giữ
 * theo THÁNG; from/to chỉ thu hẹp cửa sổ tính THỰC ĐẠT (% = thực-đạt-trong-khoảng / target-tháng).
 */
function range_of(period, from, to) {
    const month = auto_metrics.period_range(period);
    const start = from && moment(from, 'YYYY-MM-DD', true).isValid()
        ? moment(from, 'YYYY-MM-DD').startOf('day').toDate() : month.start;
    const end = to && moment(to, 'YYYY-MM-DD', true).isValid()
        ? moment(to, 'YYYY-MM-DD').endOf('day').toDate() : month.end;
    return { start, end };
}

/**
 * Tải assignment của kỳ (kèm actual + tên hiển thị từ kpi.assignment.read),
 * gắn definition (cho unit) + result = evaluate() ({missing, pct}).
 */
async function collect(db, { period, saleman }) {
    if (!period) {
        throw new Error('Thiếu kỳ (period)');
    }
    const Assignment = db.getModel('kpi.assignment');
    const domains = [['period', '=', period]];
    if (saleman) {
        domains.push(['saleman', '=', saleman]);
    }
    const assignments = await Assignment.read(domains);
    const ids = [...new Set(assignments.map((a) => a.kpi))];
    const defs = ids.length ? await db.getModel('kpi.definition').search([['id', 'IN', ids]]) : [];
    const defMap = {};
    for (const d of defs) {
        defMap[d.id] = d;
    }
    for (const a of assignments) {
        a.definition = defMap[a.kpi] || {};
        a.result = kpi_eval.evaluate(a, a.actual);
    }
    return assignments;
}

/** Nguồn thực đạt của một assignment (theo kỳ): assignment.source → definition.source → manual. */
function sourceOf(a) {
    return a.source || (a.definition && a.definition.source) || 'manual';
}

/** Đơn vị hiển thị của một assignment: kpi_unit (join) → definition.unit → ''. */
function unitOf(a) {
    return a.kpi_unit || (a.definition && a.definition.unit) || '';
}

// Số assignment tính song song tối đa tại màn Kết quả. Mỗi assignment kéo vài query nặng
// (vw_sale_report_combo / vw_bt_collection_detail) → giới hạn để không làm ngộp pool DB.
const RESULT_CONCURRENCY = 8;

/**
 * Chạy `fn` cho từng phần tử với ĐỘ SONG SONG giới hạn (không dùng lib ngoài).
 * Giữ nguyên thứ tự kết quả theo input. fn(item, index) → Promise.
 */
async function map_limit(items, limit, fn) {
    const results = new Array(items.length);
    let next = 0;
    async function worker() {
        while (true) {
            const i = next;
            next += 1;
            if (i >= items.length) {
                return;
            }
            results[i] = await fn(items[i], i);
        }
    }
    const size = Math.max(1, Math.min(limit, items.length));
    const workers = [];
    for (let w = 0; w < size; w += 1) {
        workers.push(worker());
    }
    await Promise.all(workers);
    return results;
}

/**
 * CACHE NGẮN cho màn Kết quả + App (chốt với nghiệp vụ: số được phép trễ tối đa 15 phút).
 *
 * KPI nguồn 'auto' tính LIVE mỗi lần xem — mỗi dòng vài truy vấn tổng hợp trên view thu tiền và
 * view bán hàng, nên mở đi mở lại rất tốn. Cache theo đúng bộ tham số lọc; `refresh: true` bỏ qua
 * cache (nút làm mới). Ghi thực đạt / khoá kỳ gọi `invalidate(db, period)` để không đọc phải số cũ.
 *
 * Lưu ở REDIS để mọi tiến trình dùng chung (xem cache_get); chỉ khi không có Redis mới rơi về
 * Map trong tiến trình.
 */
const RESULT_CACHE_TTL_MS = 5 * 60 * 1000;
const RESULT_CACHE_TTL_S = Math.round(RESULT_CACHE_TTL_MS / 1000);
const RESULT_CACHE = new Map(); // dự phòng trong tiến trình khi KHÔNG có Redis
const RESULT_CACHE_MAX = 200; // chặn phình bộ nhớ khi nhiều kỳ × nhiều bộ lọc
const CACHE_PREFIX = 'kpi:results:';

function cache_key(p) {
    return [p.period, p.from || '', p.to || '', p.owner == null ? '' : p.owner, p.saleman || ''].join('|');
}

/**
 * Ưu tiên Redis vì prod chạy NHIỀU TIẾN TRÌNH (pm2): cache trong tiến trình chỉ ăn khi request
 * rơi đúng tiến trình đã tính — với N tiến trình thì tỉ lệ trúng chỉ ~1/N, người dùng thấy
 * "lần nào mở cũng chậm". Redis cho mọi tiến trình dùng chung một bản.
 *
 * Xoá cache theo kỳ bằng BỘ ĐẾM PHIÊN BẢN (khoá chứa version) thay vì quét khoá: KEYS/SCAN trên
 * Redis dùng chung là thứ nên tránh, còn tăng bộ đếm thì O(1) và mọi khoá cũ tự thành rác hết hạn.
 */
function ver_key(period) {
    return `${CACHE_PREFIX}ver:${period}`;
}

async function cache_version(db, period) {
    if (!(db && db.redis)) {
        return 0;
    }
    try {
        return Number(await db.redis.get(ver_key(period))) || 0;
    } catch (e) {
        return 0; // Redis trục trặc → coi như phiên bản gốc, vẫn chạy được
    }
}

async function cache_get(db, key, period) {
    if (db && db.redis) {
        try {
            const v = await cache_version(db, period);
            const raw = await db.redis.get(`${CACHE_PREFIX}v${v}:${key}`);
            return raw ? JSON.parse(raw) : null;
        } catch (e) {
            return null; // hỏng cache thì tính lại, không được làm vỡ màn hình
        }
    }
    const hit = RESULT_CACHE.get(key);
    if (!hit) {
        return null;
    }
    if (Date.now() - hit.at > RESULT_CACHE_TTL_MS) {
        RESULT_CACHE.delete(key);
        return null;
    }
    return hit.data;
}

async function cache_set(db, key, period, data) {
    if (db && db.redis) {
        try {
            const v = await cache_version(db, period);
            await db.redis.set(`${CACHE_PREFIX}v${v}:${key}`, JSON.stringify(data), 'EX', RESULT_CACHE_TTL_S);
        } catch (e) { /* không ghi được cache thì thôi, kết quả vẫn trả bình thường */ }
        return;
    }
    if (RESULT_CACHE.size >= RESULT_CACHE_MAX) {
        RESULT_CACHE.clear();
    }
    RESULT_CACHE.set(key, { at: Date.now(), data });
}

/** Xoá cache của 1 kỳ (gọi sau khi ghi thực đạt / khoá kỳ / sửa bản gán). */
async function invalidate(db, period) {
    if (db && db.redis && period) {
        try {
            await db.redis.incr(ver_key(period));
        } catch (e) { /* không xoá được thì cùng lắm chờ hết TTL 5 phút */ }
    }
    if (!period) {
        RESULT_CACHE.clear();
        return;
    }
    for (const k of [...RESULT_CACHE.keys()]) {
        if (k.startsWith(`${period}|`)) {
            RESULT_CACHE.delete(k);
        }
    }
}

/**
 * Nạp sẵn dữ liệu DÙNG CHUNG cho cả lượt tính, truyền xuống auto_metrics.compute.
 *
 * Trước đây mỗi dòng tự tra tài khoản NVKD và chức vụ tường minh → N dòng tốn 2N truy vấn thừa,
 * mà màn hình vốn đã có sẵn danh sách NVKD. `teamCache` để một GSBH nhiều chỉ tiêu chỉ phải
 * dựng danh sách đội một lần. KHÔNG đổi cách tính: vẫn là chức vụ TƯỜNG MINH (không phải chức vụ
 * đã suy), đúng như build_sale_context tra lẻ trước đây.
 */
async function build_preload(db, assignments) {
    const ids = [...new Set((assignments || []).map((a) => a.saleman).filter((v) => v != null))];
    const preload = { accounts: {}, explicitRoles: {}, teamCache: new Map() };
    if (!ids.length) {
        return preload;
    }
    const accs = await db.getModel('user').search([['id', 'IN', ids]], { fields: ['id', 'username', 'party_id'] });
    for (const r of accs) {
        preload.accounts[r.id] = r;
    }
    preload.explicitRoles = await roles.explicit_map(db, ids);
    return preload;
}

/**
 * Dựng 1 dòng kết quả cho màn ⑤ từ 1 assignment.
 *
 * Đổi 2026-08-13 — MẶC ĐỊNH ĐỌC SỐ TÍNH SẴN: kpi_actual là "bảng kết quả tính sẵn", job hằng
 * đêm (scheduler.js, 2h sáng) ghi vào đó → màn Kết quả/App mở lên chỉ SELECT, không chạy lại
 * các truy vấn tổng hợp nặng. Chỉ tính LIVE khi tầng gọi yêu cầu (`live: true` — nút "Làm mới"
 * hoặc cửa sổ Từ/Đến ngày tuỳ chỉnh, vì số lưu sẵn là số TRỌN KỲ). Live không ghi DB — số lưu
 * chỉ do job / nút "Tính tự động" (MANAGE) ghi.
 * Kỳ đã KHOÁ hoặc quản lý GHI ĐÈ tay (override) → luôn giữ số chốt, kể cả khi live.
 */
async function build_row(db, { a, roleBySaleman, excludeCodes, start, end, preload, live: wantLive }) {
    let actualValue = a.actual && a.actual.value != null ? a.actual.value : null;
    let pct = a.result.missing ? null : a.result.pct;
    // Breakdown (combo từng cái / loại hàng) + doanh số sau CK — null nếu KPI thường.
    let lines = (a.actual && a.actual.meta && a.actual.meta.lines) || null;
    let revenue = (a.actual && a.actual.meta && a.actual.meta.revenue != null) ? a.actual.meta.revenue : null;
    let live = false;
    const stored = a.actual;
    const keepStored = stored && (stored.locked || stored.source_type === 'override');
    if (wantLive && sourceOf(a) === 'auto' && !keepStored) {
        try {
            const val = await auto_metrics.compute(db, {
                definition: a.definition, assignment: a, salemanId: a.saleman, start, end, excludeCodes, preload,
            });
            if (val !== null) {
                const v = (val && typeof val === 'object') ? val.value : val;
                actualValue = v;
                live = true;
                if (val && typeof val === 'object') {
                    lines = val.lines;
                    if (val.revenue != null) revenue = val.revenue;
                }
                const tgt = Number(a.target) || 0;
                pct = tgt > 0 ? Math.round((Number(v) / tgt) * 1000) / 10 : null;
            }
        } catch (e) { /* nguồn lỗi → vẫn để chưa có số liệu */ }
    }
    return {
        assignment: a.id,
        // KPI đếm thành viên → màn Kết quả cho bấm "Xem chi tiết N khách hàng" (nạp khi bấm).
        member_detail: !!auto_metrics.MEMBER_DETAILS[(a.definition && a.definition.code) || ''],
        saleman: a.saleman,
        saleman_name: a.saleman_name,
        role: roleBySaleman[a.saleman] || 'NVKD',
        is_director: (roleBySaleman[a.saleman] || 'NVKD') === 'GDKD',
        code: (a.definition && a.definition.code) || null,
        owner: a.owner != null ? a.owner : null,
        owner_name: a.owner_name || null,
        kpi: a.kpi,
        kpi_name: a.kpi_name,
        unit: unitOf(a),
        target: a.target,
        actual_value: actualValue, // thực thu kế toán (mẫu số tính %)
        revenue, // doanh số sau chiết khấu (gồm VAT) — null nếu KPI không phải doanh số
        pct,
        missing: actualValue == null,
        source: sourceOf(a),
        live, // true = số tạm tính LIVE theo thời điểm xem (không ghi DB)
        // Số tính sẵn: thời điểm job/`Tính tự động` ghi + trạng thái khoá kỳ — UI hiển thị
        // "Số liệu tính lúc ..." để người xem biết độ tươi và bấm Làm mới khi cần.
        computed_at: (stored && stored.computed_at) || null,
        locked: !!(stored && stored.locked),
        lines,
    };
}

/**
 * Màn ⑤ — Theo dõi % thực đạt: mỗi NVKD × KPI một dòng, sắp theo tên NVKD rồi KPI.
 * Mỗi dòng: saleman, saleman_name, kpi, kpi_name, unit, target, actual_value, pct,
 * missing, source.
 */
async function by_saleman(db, { period, from, to, owner, saleman, cache, refresh, live: liveIn }) {
    // Chế độ tính (đổi 2026-08-13): mặc định đọc SỐ TÍNH SẴN (kpi_actual — job 2h sáng ghi).
    // Tính LIVE khi: nút "Làm mới" (refresh) / cửa sổ Từ/Đến ngày tuỳ chỉnh (số lưu là số trọn
    // kỳ, không cắt được theo khoảng) / tầng gọi ép `live: true` (compute_period, test).
    const live = liveIn === true || !!refresh || !!(from || to);
    // Cache BẬT THEO YÊU CẦU của tầng gọi (HTTP/App) và CHỈ cho lượt tính LIVE — đọc số tính sẵn
    // vốn đã rẻ (vài SELECT), cache thêm chỉ tăng cơ hội trả số cũ sau khi job vừa ghi.
    const ckey = cache && live ? cache_key({ period, from, to, owner, saleman }) : null;
    if (ckey && !refresh) {
        const hit = await cache_get(db, ckey, period);
        if (hit) {
            return hit;
        }
    }
    const assignments = await collect(db, { period, saleman });
    const { start, end } = range_of(period, from, to);
    // Chức vụ theo người (GĐKD/GSBH/NVKD) — tường minh hoặc suy mặc định.
    const roleBySaleman = await roles.resolve(db, assignments);
    // Lọc theo chủ hàng đã gán: chọn 1 chủ hàng → chỉ các bản gán cho chủ hàng đó.
    // Bản gán "Tất cả chủ hàng" (owner NULL) chỉ hiện ở chế độ Tất cả (owner rỗng).
    const ownerFilter = owner != null && owner !== '' ? Number(owner) : null;
    const picked = ownerFilter ? assignments.filter((a) => Number(a.owner) === ownerFilter) : assignments;
    // Nạp MỘT LẦN config loại trừ mã SP của KỲ (bản riêng của kỳ thay thế bản mặc định) —
    // tránh đọc res.setting lặp lại. Áp cho KPI nào/vế nào do build_sale_context quyết theo config.
    const excludeCodes = await auto_metrics.read_exclude_config(db, period);
    // Cũng nạp MỘT LẦN tài khoản + chức vụ tường minh của các NVKD trong danh sách. Trước đây
    // mỗi dòng tự tra lại 2 thứ này (N dòng = 2N truy vấn thừa) dù màn hình đã có sẵn danh sách.
    const preload = await build_preload(db, picked);
    // Mỗi assignment tính ĐỘC LẬP → chạy song song có giới hạn (thay vòng lặp tuần tự N+1).
    // Thứ tự dựng không quan trọng vì rows được sort lại ngay bên dưới.
    const rows = await map_limit(picked, RESULT_CONCURRENCY, (a) => build_row(db, {
        a, roleBySaleman, excludeCodes, start, end, preload, live,
    }));
    // Sắp theo chức vụ trước: GĐKD → GSBH → NVKD; trong mỗi nhóm theo tên rồi KPI.
    rows.sort((x, y) =>
        ((roles.ORDER[x.role] != null ? roles.ORDER[x.role] : 9) - (roles.ORDER[y.role] != null ? roles.ORDER[y.role] : 9))
        || String(x.saleman_name || '').localeCompare(String(y.saleman_name || ''), 'vi')
        || String(x.kpi_name || '').localeCompare(String(y.kpi_name || ''), 'vi'));
    // `live` để UI biết đây là số tạm tính theo thời điểm xem hay số tính sẵn từ job.
    const out = { period, from: from || null, to: to || null, live, rows };
    if (ckey) {
        await cache_set(db, ckey, period, out);
    }
    return out;
}

/**
 * Màn ⑤ mức 2 — 1 NVKD xem các KPI + % đạt (không điểm tổng, không điều kiện).
 * Mỗi item: assignment, kpi, kpi_name, unit, target, actual, pct, missing, source.
 */
async function scorecard(db, { period, saleman }) {
    if (!saleman) {
        throw new Error('Thiếu nhân viên (saleman)');
    }
    const assignments = await collect(db, { period, saleman });
    const items = assignments.map((a) => ({
        assignment: a.id,
        kpi: a.kpi,
        kpi_name: a.kpi_name,
        unit: unitOf(a),
        target: a.target,
        actual: a.actual,
        pct: a.result.missing ? null : a.result.pct,
        missing: a.result.missing,
        source: sourceOf(a),
    }));
    return {
        period,
        saleman,
        saleman_name: assignments.length ? assignments[0].saleman_name : '',
        items,
    };
}

/**
 * App Đi tuyến — KPI của 1 NVKD theo tài khoản (thay K1-K5 hardcode). Tái dùng by_saleman
 * (live + breakdown), reshape gọn cho mobile. items kèm `code` (CUST_REPEAT/COMBO_KEY/
 * REVENUE_COLLECTED/...) để App map vào slot/giao diện của mình.
 */
async function saleman_scorecard(db, { period, saleman, from, to, cache, refresh }) {
    if (!period) {
        throw new Error('Thiếu kỳ (period)');
    }
    if (!saleman) {
        throw new Error('Thiếu nhân viên (saleman)');
    }
    const data = await by_saleman(db, { period, from, to, saleman, cache, refresh });
    const rows = data.rows;
    // Thời điểm tính MỚI NHẤT trong các dòng (job/`Tính tự động` ghi kpi_actual.computed_at) —
    // App hiển thị độ tươi số liệu. null = chưa có số tính sẵn nào.
    const computed_at = rows.reduce(
        (acc, r) => (r.computed_at && (!acc || r.computed_at > acc) ? r.computed_at : acc), null
    );
    return {
        period,
        from: from || null,
        to: to || null,
        live: !!data.live, // true = lượt này tính live theo thời điểm gọi (refresh/from-to)
        computed_at,
        saleman,
        saleman_name: rows.length ? rows[0].saleman_name : '',
        role: rows.length ? rows[0].role : null, // GDKD | GSBH | NVKD (chức vụ)
        items: rows.map((r) => ({
            code: r.code || null,
            kpi: r.kpi_name,
            unit: r.unit,
            target: r.target,
            actual: r.actual_value, // thực thu kế toán
            revenue: r.revenue, // doanh số sau chiết khấu (null nếu KPI không phải doanh số)
            pct: r.pct, // % thực thu / chỉ tiêu
            missing: r.missing,
            source: r.source,
            live: r.live,
            owner: r.owner,
            owner_name: r.owner_name,
            lines: r.lines || null, // breakdown từng combo / loại hàng
        })),
    };
}

/**
 * Các dòng NHẬP TAY của một assignment (KPI kết hợp tay + máy, vd VNPOST trong "Chỉ tiêu toàn
 * kênh (GĐ)"). Trả [] với KPI thường. Mỗi dòng { key, label, target, value } — value là số đang
 * lưu trong meta bản gán (null = chưa nhập).
 */
function manual_lines_of(a) {
    const specs = auto_metrics.MANUAL_LINES[(a.definition && a.definition.code) || ''] || [];
    return specs.map((s) => ({
        key: s.key,
        label: s.label,
        target: auto_metrics.meta_at(a.meta, s.target_path),
        value: auto_metrics.meta_at(a.meta, s.path),
    }));
}

/**
 * Ghi số NHẬP TAY của một dòng trong KPI kết hợp (màn ④). Số nằm ở kpi_assignment.meta nên phải
 * đọc–sửa–ghi ở server: client chỉ gửi (assignment, key, value), không gửi cả cục meta — tránh
 * đạp mất cấu hình do bản gán đã đổi ở tab khác.
 *
 * Tôn trọng khoá kỳ như thực đạt thường. Ghi xong xoá cache kỳ để màn Kết quả và App thấy số mới.
 */
async function set_manual_line(db, { assignment, key, value, user }) {
    if (!assignment) {
        throw new Error('Thiếu phân công KPI (assignment)');
    }
    const Assignment = db.getModel('kpi.assignment', user ? { user } : undefined);
    const rec = await Assignment.first([['id', '=', assignment]]);
    if (!rec) {
        throw new Error('Phân công KPI không tồn tại');
    }
    const def = await db.getModel('kpi.definition').first([['id', '=', rec.kpi]], { fields: ['id', 'code', 'source'] });
    const spec = (auto_metrics.MANUAL_LINES[(def && def.code) || ''] || []).find((s) => s.key === key);
    if (!spec) {
        throw new Error('KPI này không có dòng nhập tay');
    }
    const actual = await db.getModel('kpi.actual').first([['assignment', '=', assignment]]);
    if (actual && actual.locked) {
        throw new Error('Kỳ đã khoá — không sửa được thực đạt');
    }
    const num = value === '' || value == null ? null : Number(value);
    if (num !== null && !Number.isFinite(num)) {
        throw new Error('Số nhập tay không hợp lệ');
    }
    const meta = auto_metrics.set_meta_at(JSON.parse(JSON.stringify(rec.meta || {})), spec.path, num);
    // Truyền `source` tường minh: write() không thấy source sẽ tự đặt về mặc định của loại KPI,
    // biến một bản gán auto thành manual chỉ vì ta sửa một ô số.
    await Assignment.write({
        id: assignment,
        meta,
        source: rec.source || (def && def.source) || 'manual',
        period: rec.period, // để write() xoá cache đúng kỳ
    });
    return { assignment, key, value: num };
}

/**
 * Màn ④ — lưới nhập thực đạt: mỗi dòng 1 assignment. Nguồn lấy theo kỳ (assignment.source).
 */
async function grid(db, { period, saleman }) {
    const assignments = await collect(db, { period, saleman });
    const { start, end } = auto_metrics.period_range(period);
    const rows = [];
    for (const a of assignments) {
        const row = {
            assignment: a.id,
            saleman: a.saleman,
            saleman_name: a.saleman_name,
            owner: a.owner != null ? a.owner : null,
            owner_name: a.owner_name || null,
            kpi_name: a.kpi_name,
            unit: unitOf(a),
            target: a.target,
            source: sourceOf(a),
            actual: a.actual,
            locked: !!(a.actual && a.actual.locked),
            result: a.result,
            // Số tham chiếu tự động cho KPI nhập tay (chỉ hiển thị, không ghi actual).
            reference: null,
            // Dòng NHẬP TAY nằm trong KPI auto (KPI kết hợp) — sửa ngay tại màn này, ghi vào
            // kpi_assignment.meta chứ không phải kpi_actual.
            manual_lines: manual_lines_of(a),
        };
        if (a.definition && a.definition.code && auto_metrics.REFERENCES[a.definition.code]) {
            try {
                row.reference = await auto_metrics.reference(db, {
                    definition: a.definition, assignment: a, salemanId: a.saleman, start, end,
                });
            } catch (e) {
                // Thiếu bảng nguồn / lỗi truy vấn → vẫn giữ layout (nhãn) + đánh dấu chưa tính được.
                const meta = auto_metrics.REFERENCE_META[a.definition.code] || {};
                row.reference = Object.assign({ value: null, unavailable: true }, meta);
            }
        }
        rows.push(row);
    }
    return rows;
}

/**
 * Màn ⑤ — DANH SÁCH thành viên đã đếm của 1 assignment (KPI đếm khách). Nạp KHI BẤM, không tải
 * trước theo trang (N dòng × trăm khách là phình payload vô ích). from/to = cửa sổ đang xem
 * trên màn Kết quả; target theo THÁNG nên kỳ vẫn là assignment.period.
 */
async function members(db, { assignment, from, to }) {
    if (!assignment) {
        throw new Error('Thiếu phân công KPI (assignment)');
    }
    const a = await db.getModel('kpi.assignment').first([['id', '=', assignment]]);
    if (!a) {
        throw new Error('Phân công KPI không tồn tại');
    }
    const definition = await db.getModel('kpi.definition').first([['id', '=', a.kpi]]);
    const detail = await auto_metrics.member_details(db, {
        definition, assignment: a, salemanId: a.saleman, ...range_of(a.period, from, to),
    });
    if (!detail) {
        throw new Error('Loại KPI này không có danh sách khách hàng');
    }
    return detail;
}

// Trần số khách mỗi KPI khi XUẤT FILE — khác trần 200 của danh sách trên màn hình (nạp khi
// bấm): file Excel chịu được vài nghìn dòng, nhưng vẫn cần chặn trên để bản gán lỗi cấu hình
// không kéo cả bảng khách hàng vào một file.
const EXPORT_MEMBER_LIMIT = 10000;

/**
 * Xuất DANH SÁCH KHÁCH ĐẠT của mọi KPI đếm thành viên trong bộ lọc màn Kết quả (kỳ + Từ/Đến
 * ngày + chủ hàng) — mỗi dòng một khách, kèm NVKD/KPI để đối soát. Dùng CHUNG member_details
 * với nút "Xem chi tiết" nên số dòng mỗi KPI luôn khớp con số trên màn. KPI lỗi nguồn → bỏ
 * qua KPI đó, không chặn cả file.
 */
async function members_export(db, { period, from, to, owner }) {
    const assignments = await collect(db, { period });
    const ownerFilter = owner != null && owner !== '' ? Number(owner) : null;
    const picked = ownerFilter ? assignments.filter((a) => Number(a.owner) === ownerFilter) : assignments;
    const roleBySaleman = await roles.resolve(db, picked);
    const { start, end } = range_of(period, from, to);
    const rows = [];
    for (const a of picked) {
        const code = (a.definition && a.definition.code) || '';
        if (!auto_metrics.MEMBER_DETAILS[code]) {
            continue;
        }
        let detail;
        try {
            detail = await auto_metrics.member_details(db, {
                definition: a.definition, assignment: a, salemanId: a.saleman,
                start, end, limit: EXPORT_MEMBER_LIMIT,
            });
        } catch (e) {
            continue; // nguồn lỗi → KPI này vắng mặt trong file, các KPI khác vẫn xuất
        }
        for (const m of (detail && detail.members) || []) {
            rows.push({
                saleman: a.saleman,
                saleman_name: a.saleman_name || String(a.saleman),
                role: roleBySaleman[a.saleman] || 'NVKD',
                kpi_name: a.kpi_name,
                owner_name: a.owner_name || null,
                unit: unitOf(a),
                member_code: m.code,
                member_name: m.name,
                total: detail.total,
            });
        }
    }
    // Cùng trật tự với màn Kết quả: chức vụ → tên NVKD → KPI → mã khách.
    rows.sort((x, y) =>
        ((roles.ORDER[x.role] != null ? roles.ORDER[x.role] : 9) - (roles.ORDER[y.role] != null ? roles.ORDER[y.role] : 9))
        || String(x.saleman_name || '').localeCompare(String(y.saleman_name || ''), 'vi')
        || String(x.kpi_name || '').localeCompare(String(y.kpi_name || ''), 'vi')
        || String(x.member_code || '').localeCompare(String(y.member_code || ''), 'vi'));
    return rows;
}

/** Màn ④ — preview % cho số liệu đang gõ (chưa lưu). */
async function preview(db, { assignment, value }) {
    const list = await db.getModel('kpi.assignment').read([['kpi_assignment.id', '=', assignment]]);
    if (!list.length) {
        throw new Error('Phân công KPI không tồn tại');
    }
    return kpi_eval.evaluate(list[0], { value });
}

/**
 * Màn ④ — Khoá/Mở khoá toàn kỳ: upsert kpi_actual.locked cho MỌI assignment của kỳ
 * (assignment chưa có actual → tạo bản ghi chỉ có locked). Bỏ qua bản ghi đã đúng trạng thái.
 */
async function lock(db, { period, locked, user }) {
    const Assignment = db.getModel('kpi.assignment');
    const Actual = db.getModel('kpi.actual', user ? { user } : undefined);
    const assignments = await Assignment.search([['period', '=', period]], { fields: ['id'] });
    let changed = 0;
    for (const a of assignments) {
        const existing = await Actual.first([['assignment', '=', a.id]]);
        if (existing && !!existing.locked === !!locked) {
            continue;
        }
        await Actual.write({ assignment: a.id, locked: !!locked });
        changed += 1;
    }
    await invalidate(db, period); // khoá/mở khoá đổi cách hiển thị số → không để cache trả bản cũ
    return { total: assignments.length, changed };
}

/**
 * "Tính tự động" — tính & ghi thực đạt cho các assignment source='auto' của kỳ.
 * BỎ QUA dòng đã khoá hoặc đã bị quản lý ghi đè tay (source_type='override') — không đạp lên.
 * Mỗi dòng tính an toàn (lỗi 1 dòng không chặn dòng khác). Ghi với system_compute:true để
 * kpi.actual.write KHÔNG ép override/note (đây là máy tính, không phải ghi đè tay).
 *
 * Trả { total, computed, skipped, skipped_override }:
 * - computed: số dòng đã tính & ghi.
 * - skipped: loại KPI chưa có hàm tự động (compute=null) hoặc lỗi tính.
 * - skipped_override: bỏ qua vì kỳ đã khoá hoặc đã ghi đè tay.
 */
async function compute_period(db, { period, saleman, user }) {
    if (!period) {
        throw new Error('Thiếu kỳ (period)');
    }
    const { start, end } = auto_metrics.period_range(period);
    const assignments = await collect(db, { period, saleman });
    // Config loại trừ mã SP của kỳ — nạp 1 lần cho cả lượt "Tính tự động".
    const excludeCfg = await auto_metrics.read_exclude_config(db, period);
    const Actual = db.getModel('kpi.actual', user ? { user } : undefined);
    let computed = 0;
    let skipped = 0;
    let skipped_override = 0;
    for (const a of assignments) {
        if (a.source !== 'auto') {
            continue;
        }
        if (a.actual && (a.actual.locked || a.actual.source_type === 'override')) {
            skipped_override += 1;
            continue;
        }
        let val;
        try {
            val = await auto_metrics.compute(db, {
                definition: a.definition, assignment: a, salemanId: a.saleman, start, end, excludeCodes: excludeCfg,
            });
        } catch (e) {
            skipped += 1;
            continue;
        }
        if (val === null) {
            skipped += 1;
            continue;
        }
        const args = { assignment: a.id, value: undefined, source_type: 'auto', computed_at: new Date() };
        if (val && typeof val === 'object') {
            args.value = val.value;
            // Lưu kèm breakdown + doanh số sau chiết khấu (nếu KPI doanh số) để hiển thị lại.
            args.meta = { lines: val.lines };
            if (val.revenue != null) {
                args.meta.revenue = val.revenue;
            }
        } else {
            args.value = val;
        }
        await Actual.write(args, { system_compute: true });
        computed += 1;
    }
    await invalidate(db, period); // vừa ghi thực đạt → màn Kết quả phải đọc số mới, không lấy cache
    return { total: assignments.length, computed, skipped, skipped_override };
}

module.exports = {
    collect, by_saleman, scorecard, saleman_scorecard, grid, preview, lock, compute_period, invalidate,
    set_manual_line, members, members_export,
};
