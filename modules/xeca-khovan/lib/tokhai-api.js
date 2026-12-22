/**
 * Tệp in tờ khai cho Lilog (YCBS-01 §5.3, §11.2 L5): thủ kho BTCOM bấm "In tờ khai" trên vận đơn XECA của Lilog, Lilog gọi
 * kv.request.tokhai qua tài khoản dịch vụ. Từ bản "luồng đúng tròn" tờ khai là ĐIỆN TỬ, XECA tự cấp lúc nhận báo xuất kho; in là tuỳ
 * chọn và dùng đúng tờ khai đang có, không cấp số mới. Một lần gọi trả cả số và tệp PDF 02 liên. Gọi lại trả đúng số cũ; tệp in lại có dòng
 * "BẢN IN LẠI LẦN n". Mỗi lần gọi ghi một dòng nhật ký in (kv_document_print, kênh lilog) — không ghi mốc (kv_checkpoint).
 */
const sm = require('./state-machine');
const documents = require('./documents');
const tokhai = require('./tokhai');
const print = require('./print');
const {assertValid} = require('./validators');
const {KvError, CODES} = require('./errors');
const tokhaiAuto = require('./tokhai-auto');

// Trạng thái còn nhận báo xuất kho / cấp tờ khai: từ "đối tác đã xác nhận" tới "tài xế XECA đã nhận việc".
const PRE_PICKUP = [sm.S.CONFIRMED, sm.S.SCHEDULED, sm.S.HN_ASSIGNED, sm.S.HN_ACCEPTED];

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
            // Bản "luồng đúng tròn": tờ khai điện tử thường ĐÃ được cấp lúc nhận báo xuất kho (lib/tokhai-auto.js). Chưa có (đơn nhận báo
            // trước khi lên bản, hoặc lúc đó cấp lỗi): cấp ở đây — từ "đối tác đã xác nhận" tới trước khi tài xế XECA nhận hàng.
            if (!PRE_PICKUP.includes(req.status)){
                throw new KvError(CODES.INVALID_TRANSITION, `Đơn ${req.code} đang ở "${sm.STATUS_TEXT[req.status]}" — chỉ cấp tờ khai trước khi tài xế XECA nhận hàng`);
            }
            const r = await tokhaiAuto.ensure(client, req, {strict: true});
            doc = r.doc;
            warnings = r.warnings;
            if (warnings.length) db.app && db.app.logger && db.app.logger.warn({code: req.code, count: warnings.length}, 'kv tokhai: dữ liệu giữ chỗ');
        } else if (doc.status !== 'issued' && doc.status !== 'handed_over'){
            throw new KvError(CODES.INVALID_TRANSITION, `Tờ khai ${doc.no} đã ${doc.status}`);
        } else if (doc.data && Array.isArray(doc.data.missing) && doc.data.missing.length){
            // Tờ khai điện tử cấp khi cấu hình còn thiếu: bản in cần đủ thông tin. Đã bổ sung thì dựng lại nội dung, GIỮ NGUYÊN số.
            const built = await tokhaiAuto.buildData(client, req, doc.no, new Date(doc.issued_at || Date.now()));
            if (built.missing.length || doc.status !== 'issued'){
                throw new KvError(CODES.VALIDATION, (built.missing.length ? built.missing : doc.data.missing).map(m => `${m} — Vận hành XECA bổ sung cấu hình`));
            }
            await client.query('UPDATE kv_document SET data = $2, updated_at = NOW() WHERE id = $1', [doc.id, JSON.stringify(built.data)]);
            doc = Object.assign({}, doc, {data: built.data});
            warnings = built.warnings;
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
