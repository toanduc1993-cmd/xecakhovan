/**
 * Lịch sử THÊM/BỚT điểm bán khỏi tuyến (tab "Lịch sử KH" panel TUYẾN) — logic thuần.
 * Khác Lịch sử ở panel ĐIỂM BÁN (đổi thông tin KH). Nguồn: sys_log của rt.route.line.
 *
 * sys_log (template-core base):
 *  - Thêm KH (tạo line): action bắt đầu 'tạo', category 'rt.route.line', objectid=line.id,
 *    info = args đã ghi (có route + customer).
 *  - Xóa KH (xóa line): action 'xóa', category 'rt.route.line.delete', objectid=0,
 *    info = { domains, row_count } với domains dạng [['id','IN',[ids]]] (common-model-delete).
 * -> Map line.id -> {customer, route} từ các log TẠO để suy ra KH/tuyến cho log XÓA.
 */
const moment = require('moment');

const TZ_OFFSET_MIN = 420; // GMT+7

/** 'DD/MM/YYYY HH:mm:ss' theo GMT+7; rỗng nếu không hợp lệ. */
function _vn(ts) {
    if (!ts) return '';
    const m = moment(ts);
    return m.isValid() ? m.utcOffset(TZ_OFFSET_MIN).format('DD/MM/YYYY HH:mm:ss') : '';
}

/** 'YYYY-MM-DD' theo GMT+7 (để lọc theo kỳ). */
function _vnDay(ts) {
    if (!ts) return '';
    const m = moment(ts);
    return m.isValid() ? m.utcOffset(TZ_OFFSET_MIN).format('YYYY-MM-DD') : '';
}

function _isCreate(log) {
    return String((log && log.action) || '').indexOf('tạo') === 0;
}

function _isDelete(log) {
    const cat = String((log && log.category) || '');
    const act = String((log && log.action) || '');
    return cat.endsWith('.delete') || act.indexOf('xóa') === 0 || act.indexOf('xoá') === 0;
}

/** Trích id bản ghi từ info.domains của log xóa: [['id','IN',[ids]]] hoặc [['id','=',n]]. */
function extractLineIds(domains) {
    const ids = [];
    if (!Array.isArray(domains)) return ids;
    for (const term of domains) {
        if (!Array.isArray(term)) continue; // bỏ toán tử '|' '&' '!'
        const field = term[0];
        const val = term[2];
        if (field !== 'id') continue;
        const vals = Array.isArray(val) ? val : [val];
        for (const v of vals) {
            const n = Number(v);
            if (Number.isFinite(n)) ids.push(n);
        }
    }
    return ids;
}

/**
 * Tái dựng lịch sử thêm/bớt KH của 1 tuyến.
 * @param {object[]} logs sys_log (category 'rt.route.line' + 'rt.route.line.delete'), bất kỳ thứ tự.
 *        Mỗi log: { username, action, category, objectid, info, created_at }.
 * @param {object} ctx { routeId, custById {custId:{code,name}}, from?, to?, q? }
 * @returns {object[]} mỗi dòng (MỚI nhất trước): { '#', ma_kh, ten_kh, ngay, nguoi, hanh_dong }
 */
function buildRoutePointHistory(logs, ctx = {}) {
    const routeId = Number(ctx.routeId);
    const custById = ctx.custById || {};

    // Bản đồ line.id -> {customer, route} từ các log không phải xóa (tạo/cập nhật mang info).
    const lineMeta = {};
    for (const log of logs || []) {
        if (_isDelete(log)) continue;
        const info = (log && log.info) || {};
        if (log.objectid && (info.customer != null || info.route != null)) {
            const prev = lineMeta[log.objectid] || {};
            lineMeta[log.objectid] = {
                customer: info.customer != null ? info.customer : prev.customer,
                route: info.route != null ? info.route : prev.route,
            };
        }
    }

    const events = [];
    for (const log of logs || []) {
        const info = (log && log.info) || {};
        if (_isDelete(log)) {
            for (const lid of extractLineIds(info.domains)) {
                const meta = lineMeta[lid];
                if (!meta || Number(meta.route) !== routeId) continue;
                events.push({ customer: meta.customer, time: log.created_at, user: log.username || '', action: 'Xóa' });
            }
        } else if (_isCreate(log)) {
            if (Number(info.route) !== routeId) continue;
            events.push({ customer: info.customer, time: log.created_at, user: log.username || '', action: 'Thêm' });
        }
    }

    let rows = events.map((e) => {
        const c = custById[e.customer] || {};
        return {
            ma_kh: c.code || '',
            ten_kh: c.name || '',
            ngay: _vn(e.time),
            nguoi: e.user,
            hanh_dong: e.action,
            _t: e.time ? new Date(e.time).getTime() : 0,
            _day: _vnDay(e.time),
            _hay: `${c.code || ''} ${c.name || ''}`.toLowerCase(),
        };
    });

    if (ctx.from) rows = rows.filter((r) => r._day && r._day >= ctx.from);
    if (ctx.to) rows = rows.filter((r) => r._day && r._day <= ctx.to);
    if (ctx.q && String(ctx.q).trim()) {
        const q = String(ctx.q).trim().toLowerCase();
        rows = rows.filter((r) => r._hay.includes(q));
    }

    rows.sort((a, b) => b._t - a._t); // mới nhất trước
    return rows.map((r, i) => ({
        '#': i + 1,
        ma_kh: r.ma_kh,
        ten_kh: r.ten_kh,
        ngay: r.ngay,
        nguoi: r.nguoi,
        hanh_dong: r.hanh_dong,
    }));
}

module.exports = { buildRoutePointHistory, extractLineIds };
