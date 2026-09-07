/**
 * lib/vnpost_stock_sync.js — C3 Việc 3: job đồng bộ tồn kho VNPOST từ btcom26.
 * Logic tách khỏi model để test bằng provider mock + model giả (không DB).
 *
 * Bám Hướng dẫn tích hợp v1.0 (docs/dms-plan/btcom26/HUONG-DAN-TICH-HOP-DMS.md):
 * - Gate /health: incremental mà data_as_of < hôm nay 00:00 (+07:00) → HOÃN, lên lịch thử lại sau 30'
 *   (tối đa 6 lần/ngày) qua sys.schedule (KHÔNG tự chế cron). Full: vẫn chạy, chỉ cảnh báo.
 * - Phạm vi: chỉ external_code của điểm vnpost đang hoạt động, gửi outlet_codes theo lô ≤ 200.
 * - Phân trang cursor tới has_more=false — trang returned:0 + has_more:true VẪN TIẾP.
 * - Mốc last_sync = as_of của response ĐẦU TIÊN (giờ btcom26), CHỈ ghi khi hoàn tất mọi trang.
 * - incremental: updated_since=last_sync, include_zero=true (dòng về 0 vẫn cập nhật); full: không
 *   updated_since, include_zero=true, xong xoá dòng của điểm trong phạm vi không còn xuất hiện.
 * - Upsert từng trang (idempotent) → lỗi giữa chừng không mất phần đã kéo, lần sau kéo lại từ mốc cũ.
 */
const moment = require('moment');

const SETTING_IDS = {
    last_sync: 'route.vnpost_stock.last_sync',           // as_of btcom26 của lần thành công gần nhất
    last_success_at: 'route.vnpost_stock.last_success_at',
    last_full_at: 'route.vnpost_stock.last_full_at',
    defer: 'route.vnpost_stock.defer',                   // JSON { date: 'YYYY-MM-DD', count }
};
const SETTING_NAMES = {
    [SETTING_IDS.last_sync]: 'Tồn kho VNPOST — mốc last_sync (as_of btcom26)',
    [SETTING_IDS.last_success_at]: 'Tồn kho VNPOST — lần đồng bộ thành công gần nhất',
    [SETTING_IDS.last_full_at]: 'Tồn kho VNPOST — lần đồng bộ toàn bộ gần nhất',
    [SETTING_IDS.defer]: 'Tồn kho VNPOST — đếm số lần hoãn trong ngày',
};
const BATCH_CODES = 200;
const PAGE_SIZE = 200;
const MAX_PAGES_PER_BATCH = 10000; // lưới an toàn chống cursor lặp vô hạn
const DEFER_RETRY_MINUTES = 30;
const DEFER_MAX_PER_DAY = 6;
const RETRY_TASK_NAME = 'Tồn kho VNPOST — thử lại sau hoãn';
const RETRY_TASK_SCRIPT = 'route/tasks/vnpost-stock-sync.js incremental';
const MANUAL_TASK_NAME = 'Tồn kho VNPOST — chạy tay';
const RUNNING_STALE_HOURS = 3; // log 'running' quá 3h coi như kẹt (process chết) → không chặn lượt mới
const TZ_OFFSET = 7; // +07:00

async function readSetting(db, id) {
    try {
        const v = await db.getModel('res.setting').readStr(id);
        return v == null || v === '' || v === '-' ? null : v;
    } catch (e) {
        return null;
    }
}

/** Ghi setting SỐNG (không write_only) — res.setting bắt buộc _value không rỗng → dùng '-' khi null. */
async function writeSetting(db, id, value) {
    const Setting = db.getModel('res.setting');
    await Setting.write({
        id, _value: value == null || value === '' ? '-' : String(value),
        name: SETTING_NAMES[id] || id, description: '', category: 'route', module: 'route', datatype: 'string',
    });
}

function chunk(arr, n) {
    const out = [];
    for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
    return out;
}

/** data_as_of có trước 00:00 hôm nay (+07:00) không — dữ liệu đêm btcom26 chưa về. */
function isDataStale(dataAsOf, now) {
    if (!dataAsOf) return true;
    const d = moment.parseZone(dataAsOf);
    if (!d.isValid()) return true;
    const todayStart = moment(now).utcOffset(TZ_OFFSET).startOf('day');
    return d.isBefore(todayStart);
}

/**
 * Lên lịch thử lại sau 30' qua sys.schedule (runner modules/system/schedule.js: task = "script args",
 * repeat=false → next_run = start_date, chạy 1 lần rồi COMPLETED). Tối đa 6 lần/ngày (setting defer).
 * Idempotent: đã có dòng READY cùng tên → chỉ cập nhật start_date.
 */
async function scheduleRetry(db, now) {
    const today = moment(now).utcOffset(TZ_OFFSET).format('YYYY-MM-DD');
    let defer = { date: today, count: 0 };
    try { const raw = await readSetting(db, SETTING_IDS.defer); if (raw) { const p = JSON.parse(raw); if (p && p.date === today) defer = p; } } catch (e) { /* rác → đếm lại */ }
    if (defer.count >= DEFER_MAX_PER_DAY) return { scheduled: false, count: defer.count, reason: `đã hoãn ${defer.count} lần hôm nay — không thử lại nữa` };
    defer.count += 1;
    await writeSetting(db, SETTING_IDS.defer, JSON.stringify(defer));
    const at = moment(now).add(DEFER_RETRY_MINUTES, 'minutes').toDate();
    await upsertOneOffSchedule(db, RETRY_TASK_NAME, RETRY_TASK_SCRIPT, at);
    return { scheduled: true, at, count: defer.count };
}

/** Dòng sys.schedule chạy 1 lần: tái dùng theo TÊN (kể cả đã COMPLETED lần trước) → không tích tụ dòng. */
async function upsertOneOffSchedule(db, name, task, at) {
    const Schedule = db.getModel('sys.schedule');
    const existing = await Schedule.first([['name', '=', name]]);
    const data = { name, task, repeat: false, cron_string: '* * * * *', start_date: at, status: Schedule.status.READY.id };
    if (existing) data.id = existing.id;
    return Schedule.write(data);
}

/** Lượt đang chạy (log status='running' trong RUNNING_STALE_HOURS) → dòng log, không → null. */
async function isRunning(db, now) {
    const Log = db.getModel('rt.vnpost.stock.sync.log');
    const since = moment(now || new Date()).subtract(RUNNING_STALE_HOURS, 'hours').toDate();
    const [row] = await Log.search([['status', '=', 'running'], ['started_at', '>=', since]], { orderBy: 'id DESC', limit: 1 });
    return row || null;
}

/** Nút web: xếp lịch chạy NGAY (1 lần) qua sys.schedule — runner thực thi ngoài request HTTP. */
async function queueManualRun(db, mode, who) {
    const task = `route/tasks/vnpost-stock-sync.js ${mode === 'full' ? 'full' : 'incremental'} --by=${String(who || 'manual').replace(/\s+/g, '_')}`;
    return upsertOneOffSchedule(db, `${MANUAL_TASK_NAME} (${mode === 'full' ? 'full' : 'incremental'})`, task, new Date());
}

/**
 * Đồng bộ chính. opts { mode, provider, model (rt.vnpost.stock), force?, now?, triggered_by? }.
 * Trả { ok, status: 'success'|'deferred'|'error'|'skipped', mode, outlets, rows, pages, deleted, as_of, message, log_id }.
 * KHÔNG ném khi lỗi dữ liệu/mạng (đã ghi log) — ném chỉ khi thiếu tham số lập trình.
 */
async function syncVnpostStock(db, opts) {
    const { provider, model } = opts;
    if (!provider || !model) throw new Error('syncVnpostStock: thiếu provider/model');
    const now = () => (opts.now ? opts.now() : new Date());
    const startedAt = now();
    const Log = db.getModel('rt.vnpost.stock.sync.log');
    let mode = opts.mode === 'full' ? 'full' : 'incremental';
    // Khoá chống chạy song song (job lịch + chạy tay / thử lại): có lượt running còn tươi → bỏ qua lượt này.
    const running = await isRunning(db, startedAt);
    if (running && !opts.ignoreRunning) {
        return { ok: false, status: 'skipped', mode, message: `Bỏ qua — lượt #${running.id} đang chạy` };
    }
    const log = await Log.write({ mode, status: 'running', started_at: startedAt, triggered_by: opts.triggered_by || 'schedule' });
    const logId = log && log.id;
    const finish = async (patch) => {
        const finishedAt = now();
        const data = Object.assign({ id: logId, finished_at: finishedAt, duration_ms: finishedAt - startedAt }, patch);
        if (logId != null) await Log.write(data);
        return Object.assign({ ok: patch.status === 'success', mode, log_id: logId }, patch);
    };
    const errors = [];
    const stat = { outlets: 0, outlets_returned: 0, rows: 0, pages: 0, deleted: 0 };
    try {
        const codes = await model.scope_codes();
        stat.outlets = codes.length;
        if (!codes.length) {
            return finish({ status: 'success', message: 'Không có điểm VNPOST (đang hoạt động, có Mã điểm VNPOST) trong phạm vi — không kéo', ...stat });
        }
        // Gate /health
        const health = await provider.health();
        const dataAsOf = health && health.data_as_of ? moment.parseZone(health.data_as_of).toDate() : null;
        const stale = isDataStale(health && health.data_as_of, startedAt);
        let warn = '';
        if (stale && mode === 'incremental' && !opts.force) {
            const r = await scheduleRetry(db, startedAt);
            const msg = `HOÃN — dữ liệu đêm btcom26 chưa về (data_as_of=${health && health.data_as_of}); `
                + (r.scheduled ? `thử lại lúc ${moment(r.at).utcOffset(TZ_OFFSET).format('HH:mm')} (lần ${r.count}/${DEFER_MAX_PER_DAY})` : r.reason);
            return finish({ status: 'deferred', message: msg, data_as_of: dataAsOf, ...stat, retry: r });
        }
        if (stale) warn = `Cảnh báo: data_as_of=${health && health.data_as_of} cũ hơn hôm nay. `;

        const lastSync = await readSetting(db, SETTING_IDS.last_sync);
        let updatedSince = null;
        if (mode === 'incremental') {
            if (!lastSync) {
                warn += 'Chưa có mốc last_sync → chạy như FULL. ';
                mode = 'full';
            } else {
                updatedSince = lastSync;
            }
        }
        if (logId != null) await Log.write({ id: logId, mode, updated_since: updatedSince, data_as_of: dataAsOf });

        let firstAsOf = null;
        const seen = new Set();
        const syncedAt = startedAt;
        for (const [bi, batch] of chunk(codes, BATCH_CODES).entries()) {
            let cursor = null;
            let pageNo = 0;
            for (;;) {
                pageNo += 1;
                if (pageNo > MAX_PAGES_PER_BATCH) throw Object.assign(new Error(`Quá ${MAX_PAGES_PER_BATCH} trang trong 1 lô — cursor có thể lặp`), { batch: bi + 1, page: pageNo });
                let resp;
                try {
                    resp = await provider.outletsStock({ outlet_codes: batch, updated_since: updatedSince, include_zero: true, page_size: PAGE_SIZE, cursor });
                } catch (e) {
                    throw Object.assign(e, { batch: bi + 1, page: pageNo });
                }
                if (!firstAsOf && resp.as_of) firstAsOf = resp.as_of;
                stat.pages += 1;
                const rows = [];
                for (const o of resp.outlets || []) {
                    if (!o || o.outlet_code == null) continue;
                    seen.add(String(o.outlet_code));
                    for (const it of o.items || []) {
                        if (!it || it.sku == null) continue;
                        rows.push(model.constructor.rowFrom(o, it, { synced_at: syncedAt, as_of: firstAsOf || resp.as_of }));
                    }
                }
                if (rows.length) stat.rows += await model.upsert_rows(rows); // upsert TỪNG TRANG (idempotent)
                const page = resp.page || {};
                if (page.has_more) {
                    if (!page.next_cursor) throw Object.assign(new Error('has_more=true nhưng next_cursor rỗng'), { batch: bi + 1, page: pageNo });
                    cursor = page.next_cursor;
                    continue; // kể cả returned:0
                }
                break;
            }
        }
        stat.outlets_returned = seen.size;
        if (mode === 'full') {
            // (a) điểm trong phạm vi không xuất hiện → xoá hết dòng; (b) điểm có dữ liệu nhưng SKU không còn
            // được trả (full không trả SKU đã gỡ khỏi danh mục) → dòng có synced_at < mốc lượt là dòng "ma".
            stat.deleted = await model.purge_missing(codes, [...seen], { at: now() });
            stat.deleted += await model.purge_stale([...seen], syncedAt, { at: now() });
        }
        // Hoàn tất mọi trang → mới ghi mốc.
        if (firstAsOf) await writeSetting(db, SETTING_IDS.last_sync, firstAsOf);
        await writeSetting(db, SETTING_IDS.last_success_at, moment(now()).toISOString());
        if (mode === 'full') await writeSetting(db, SETTING_IDS.last_full_at, moment(now()).toISOString());
        await writeSetting(db, SETTING_IDS.defer, JSON.stringify({ date: moment(now()).utcOffset(TZ_OFFSET).format('YYYY-MM-DD'), count: 0 }));
        const asOfDate = firstAsOf ? moment.parseZone(firstAsOf).toDate() : null;
        return finish({
            status: 'success', as_of: asOfDate, data_as_of: dataAsOf, ...stat, errors: [],
            message: `${warn}${mode === 'full' ? 'FULL' : 'INCREMENTAL'}: ${stat.outlets_returned}/${stat.outlets} điểm có dữ liệu · ${stat.rows} dòng · ${stat.pages} trang` + (mode === 'full' ? ` · xoá ${stat.deleted}` : '') + (firstAsOf ? ` · as_of=${firstAsOf}` : ''),
        });
    } catch (e) {
        errors.push({ batch: e.batch || null, page: e.page || null, message: e.message, code: e.code || null, request_id: e.request_id || null, status: e.status || null });
        return finish({ status: 'error', message: `LỖI — không đổi last_sync: ${e.message}`, errors, ...stat });
    }
}

module.exports = { syncVnpostStock, scheduleRetry, isDataStale, isRunning, queueManualRun, upsertOneOffSchedule, readSetting, writeSetting, SETTING_IDS, RETRY_TASK_NAME, RETRY_TASK_SCRIPT, MANUAL_TASK_NAME, DEFER_MAX_PER_DAY, DEFER_RETRY_MINUTES, BATCH_CODES };
