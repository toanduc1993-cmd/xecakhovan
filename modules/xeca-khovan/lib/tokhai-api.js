/**
 * Cấp số + tệp in tờ khai cho Lilog (YCBS-01 §5.3, §11.2 L5): thủ kho BTCOM bấm "In tờ khai" trên vận đơn XECA của Lilog, Lilog gọi
 * kv.request.tokhai qua tài khoản dịch vụ. Một lần gọi trả cả số và tệp PDF 02 liên. Gọi lại trả đúng số cũ; tệp in lại có dòng
 * "BẢN IN LẠI LẦN n". Mỗi lần gọi ghi một dòng nhật ký in (kv_document_print, kênh lilog) — không ghi mốc (kv_checkpoint).
 */
const sm = require('./state-machine');
const documents = require('./documents');
const tokhai = require('./tokhai');
const packs = require('./packs');
const contact = require('./contact');
const hubs = require('./hubs');
const print = require('./print');
const {assertValid} = require('./validators');
const {KvError, CODES} = require('./errors');

/**
 * @param {object} db
 * @param {object} user tài khoản dịch vụ Lilog
 * @param {{source_system?, source_id, printed_by, reprint?, reason?}} args
 * @param {{render?: Function}} [opts] tiêm cho test
 */
async function issue(db, user, args, opts = {}){
    assertValid('tokhai', args);
    const source = args.source_system || 'lilog-btcom';
    const client = await db.pool.connect();
    let doc;
    let printNo;
    let warnings = [];
    try {
        await client.query('BEGIN');
        const rs = await client.query('SELECT * FROM kv_request WHERE source_system = $1 AND source_id = $2 FOR UPDATE',
            [source, String(args.source_id)]);
        if (rs.rowCount === 0) throw new KvError(CODES.NOT_FOUND, `Không có đơn nguồn ${args.source_id}`);
        const req = rs.rows[0];
        if (req.leg !== sm.LEG.HN_TO_SN) throw new KvError(CODES.VALIDATION, 'Tờ khai gửi hàng chỉ cho đơn giao kho (KV1)');
        const docs = await documents.current(client, req.id);
        doc = docs.tokhai;
        if (!doc){
            // Điều kiện cấp số: "Tài xế XECA đã nhận việc" và đã nhận báo xuất kho của Lilog (YCBS-01 §5.3).
            if (req.status !== sm.S.HN_ACCEPTED){
                throw new KvError(CODES.INVALID_TRANSITION, `Đơn ${req.code} đang ở "${sm.STATUS_TEXT[req.status]}" — chỉ cấp tờ khai khi tài xế XECA đã nhận việc`);
            }
            if (!(Number(req.shipped_report_no) > 0)){
                throw new KvError(CODES.WAITING_SOURCE, 'XECA chưa nhận báo xuất kho của đơn — xuất phiếu chuyển kho trên Lilog trước');
            }
            const lines = (await client.query('SELECT * FROM kv_request_line WHERE request = $1 ORDER BY sort_order, id', [req.id])).rows
                .map(l => Object.assign(l, {expired_date: l.expired_date instanceof Date ? sm.isoDate(l.expired_date) : l.expired_date}));
            const parties = hubs.partiesFor(await hubs.loadHub(client, req.hub), await tokhai.loadSender(client));
            const missing = tokhai.missingFields(parties);
            if (missing.length) throw new KvError(CODES.VALIDATION, missing.map(m => `${m} — Vận hành XECA bổ sung cấu hình`));
            // Giá trị giữ chỗ / số điện thoại sai: chỉ cảnh báo, không chặn (YCBS-03 gói A, quyết định 6).
            warnings = tokhai.placeholderWarnings(parties, await contact.loadInvalid(client));
            if (warnings.length) db.app && db.app.logger && db.app.logger.warn({code: req.code, count: warnings.length}, 'kv tokhai: dữ liệu giữ chỗ');
            const revision = await documents.nextTokhaiRevision(client, req.id);
            const no = tokhai.tokhaiNo(req.code, revision);
            const at = new Date();
            // YCBS-03 Gói C: tổng số kiện trên tờ khai khi bật số kiện (thùng nguyên theo số đã xuất + kiện gom lẻ).
            const ps = packs.stored(req);
            const packInfo = await packs.isOn(client) ? packs.summary(lines, {loose: ps.loose, total: ps.total}) : null;
            const data = Object.assign(tokhai.buildToKhai({req, lines, parties, no, at, packs: packInfo}), warnings.length ? {warnings} : {});
            doc = await documents.insert(client, {request: req.id, kind: 'tokhai', no, revision, status: 'issued', step: 7, data,
                issued_at: at.toISOString()});
        } else if (doc.status !== 'issued' && doc.status !== 'handed_over'){
            throw new KvError(CODES.INVALID_TRANSITION, `Tờ khai ${doc.no} đã ${doc.status}`);
        }
        if (doc.data && Array.isArray(doc.data.warnings) && !warnings.length) warnings = doc.data.warnings;
        printNo = await documents.logPrint(client, doc.id, {by: args.printed_by, channel: 'lilog', reason: args.reason});
        await client.query('COMMIT');
    } catch (e){
        await client.query('ROLLBACK').catch(() => {});
        throw e;
    } finally {
        client.release();
    }
    const render = opts.render || print.render;
    const file = await render(db, tokhai.PRINT_CATEGORY, tokhai.printData(doc, printNo), {copies: tokhai.copies(doc.no)});
    await db.pool.query('UPDATE kv_document_print SET file_sha256 = $3 WHERE document = $1 AND print_no = $2', [doc.id, printNo, file.sha256]);
    return {
        no: doc.no, status: doc.status, issued_at: doc.issued_at, print_no: printNo, warnings,
        file: {name: `${doc.no}.pdf`, content_type: 'application/pdf', sha256: file.sha256, base64: file.buffer.toString('base64')},
    };
}

module.exports = {issue};
