/**
 * Tờ khai ĐIỆN TỬ (bản "luồng đúng tròn" 22/12/2026, quyết định 1): XECA tự cấp tờ khai gửi hàng ngay khi nhận báo xuất kho của Lilog —
 * không chờ thủ kho bấm "In tờ khai". Lần báo n+1 huỷ tờ khai cũ và cấp lại (hậu tố -A, -B…) như trước. In là TUỲ CHỌN: Lilog in thì dùng
 * đúng tờ khai đang có, không cấp số mới (lib/tokhai-api.js). Mã bàn giao 6 số vẫn dẫn xuất từ số tờ khai (state-machine.handoverCode).
 *
 * Thiếu cấu hình người gửi / người nhận / đơn vị vận tải: VẪN cấp (không chặn hàng đi), ghi `data.missing` để Vận hành XECA bổ sung;
 * bản in chỉ ra được khi đã đủ (lib/tokhai-api.js dựng lại nội dung, giữ nguyên số).
 */
const sm = require('./state-machine');
const documents = require('./documents');
const tokhai = require('./tokhai');
const packs = require('./packs');
const contact = require('./contact');
const hubs = require('./hubs');
const {KvError, CODES} = require('./errors');

/** Nội dung tờ khai theo dòng hiện có của yêu cầu. @returns {{data, warnings, missing}} */
async function buildData(client, req, no, at){
    const lines = (await client.query('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order, id', [req.id])).rows
        .map(l => Object.assign(l, {expired_date: l.expired_date instanceof Date ? sm.isoDate(l.expired_date) : l.expired_date}));
    const parties = hubs.partiesFor(await hubs.loadHub(client, req.hub), await tokhai.loadSender(client));
    const missing = tokhai.missingFields(parties);
    // Giá trị giữ chỗ / số điện thoại sai: chỉ cảnh báo, không chặn (YCBS-03 gói A, quyết định 6).
    const warnings = tokhai.placeholderWarnings(parties, await contact.loadInvalid(client));
    // YCBS-03 Gói C: tổng số kiện Lilog của các dòng đã xuất (qty_box gói gửi trong báo xuất kho) khi bật số kiện.
    const packInfo = await packs.isOn(client) ? packs.summary(lines) : null;
    const data = Object.assign(tokhai.buildToKhai({req, lines, parties, no, at, packs: packInfo}), {electronic: true},
        warnings.length ? {warnings} : {}, missing.length ? {missing} : {});
    return {data, warnings, missing};
}

/**
 * Tờ khai hiện hành của yêu cầu; chưa có thì cấp (cần đã nhận báo xuất kho). Chạy trong transaction của nơi gọi.
 * @param {{strict?: boolean}} [opts] strict: thiếu cấu hình thì ném lỗi thay vì cấp (đường in của Lilog khi chưa có tờ khai)
 * @returns {{doc, created: boolean, warnings: string[], missing: string[]}}
 */
async function ensure(client, req, opts = {}){
    const cur = (await documents.current(client, req.id)).tokhai;
    if (cur) return {doc: cur, created: false, warnings: (cur.data && cur.data.warnings) || [], missing: (cur.data && cur.data.missing) || []};
    if (req.leg !== sm.LEG.HN_TO_SN) throw new KvError(CODES.VALIDATION, 'Tờ khai gửi hàng chỉ cho đơn giao kho (KV1)');
    if (!(Number(req.shipped_report_no) > 0)){
        throw new KvError(CODES.WAITING_SOURCE, 'XECA chưa nhận báo xuất kho của đơn — xuất phiếu chuyển kho trên Lilog trước');
    }
    const revision = await documents.nextTokhaiRevision(client, req.id);
    const no = tokhai.tokhaiNo(req.code, revision);
    const at = new Date();
    const {data, warnings, missing} = await buildData(client, req, no, at);
    if (missing.length && opts.strict) throw new KvError(CODES.VALIDATION, missing.map(m => `${m} — Vận hành XECA bổ sung cấu hình`));
    const doc = await documents.insert(client, {request: req.id, kind: 'tokhai', no, revision, status: 'issued', step: 7, data, issued_at: at.toISOString()});
    return {doc, created: true, warnings, missing};
}

/**
 * Như ensure() nhưng KHÔNG làm hỏng việc đang làm (nhận báo xuất kho): lỗi thì hoàn về điểm lưu, trả {doc: null, error}. Tờ khai sẽ được
 * cấp lại ở lần báo sau, khi Lilog in, hoặc khi tài xế xác nhận nhận hàng (transition pick_up).
 */
async function ensureQuiet(client, req, logger){
    try {
        await client.query('SAVEPOINT kv_tokhai_auto');
        const r = await ensure(client, req);
        await client.query('RELEASE SAVEPOINT kv_tokhai_auto');
        return r;
    } catch (e){
        // Hoàn về điểm lưu lỗi (vd mất kết nối): không nuốt im lặng — ghi nhật ký kèm mã yêu cầu và lỗi gốc. Hành vi trả về không đổi.
        await client.query('ROLLBACK TO SAVEPOINT kv_tokhai_auto').catch(err => logError(logger,
            {request_id: req.id, code: req.code, err: err.message, cause: e.message}, 'kv tokhai-auto: không hoàn về được điểm lưu sau khi cấp tờ khai lỗi'));
        return {doc: null, created: false, warnings: [], missing: [], error: e.message};
    }
}

/** Mức error; nơi gọi không truyền logger (kiểm thử, script) thì ra console. */
function logError(logger, info, msg){
    if (logger && typeof logger.error === 'function') logger.error(info, msg);
    else console.error(msg, JSON.stringify(info));
}

module.exports = {ensure, ensureQuiet, buildData};
