/**
 * Chứng từ của yêu cầu (SPEC-ycbs01 §3.2 T3, §4.2, §4.4): tờ khai (tokhai), phiếu xuất kho PX (px), biên bản chênh lệch (bbcl).
 * Mọi hàm nhận `client` đang trong transaction của KvRequest.transition() / ingest — không tự commit.
 *
 * Trạng thái:
 *   tokhai: issued -> handed_over | cancelled (số đã huỷ không dùng lại; cấp lại hậu tố -A, -B…)
 *   px:     printed -> received_by_driver -> two_returned -> copy3_received | cancelled
 *   bbcl:   pending -> confirmed (biên bản b9 — hai tài xế); b12 tạo thẳng confirmed
 */
const crypto = require('crypto');
const {KvError, CODES} = require('./errors');

// Chuyển tiếp hợp lệ — không nhảy bước (tiến trình chứng từ PX, YCBS-01 §10.4).
const NEXT = {
    tokhai: {handed_over: ['issued'], cancelled: ['issued']},
    px: {printed: ['printed', 'cancelled'], received_by_driver: ['printed'], two_returned: ['received_by_driver'],
        copy3_received: ['two_returned'], cancelled: ['printed', 'received_by_driver']},
    bbcl: {confirmed: ['pending']},
};

/** Chứng từ hiện hành (không huỷ, mới nhất) theo loại; bbcl tách theo bước. */
async function current(client, requestId){
    const rows = (await client.query(
        'SELECT * FROM kv_document WHERE request = $1 ORDER BY created_at DESC, revision DESC', [requestId])).rows;
    const pick = (kind, step) => rows.find(d => d.kind === kind && d.status !== 'cancelled' && (step === undefined || d.step === step)) || null;
    return {
        tokhai: pick('tokhai'), px: pick('px') || rows.find(d => d.kind === 'px') || null,
        bbcl9: pick('bbcl', 9), bbcl12: pick('bbcl', 12), all: rows,
    };
}

async function insert(client, doc){
    const id = crypto.randomUUID();
    await client.query(
        `INSERT INTO kv_document (id, request, kind, no, revision, status, step, data, issued_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW(),NOW())`,
        [id, doc.request, doc.kind, doc.no, doc.revision || 0, doc.status, doc.step || null, JSON.stringify(doc.data || {}), doc.issued_at || null]);
    return Object.assign({id}, doc);
}

async function setStatus(client, doc, to, extra = {}){
    const allowed = (NEXT[doc.kind] || {})[to] || [];
    if (!allowed.includes(doc.status)){
        throw new KvError(CODES.INVALID_TRANSITION, `Chứng từ ${doc.no}: không chuyển được từ "${doc.status}" sang "${to}"`);
    }
    const sets = ['status = $2', 'updated_at = NOW()'];
    const vals = [doc.id, to];
    if (to === 'cancelled'){
        vals.push(extra.reason || null);
        sets.push('cancelled_at = NOW()', `cancel_reason = $${vals.length}`);
    }
    if (extra.data){
        vals.push(JSON.stringify(extra.data));
        sets.push(`data = $${vals.length}`);
    }
    await client.query(`UPDATE kv_document SET ${sets.join(', ')} WHERE id = $1`, vals);
    return Object.assign({}, doc, {status: to});
}

/** Ghi một lần in; trả lần in thứ mấy. */
async function logPrint(client, docId, {by, channel, reason, sha256, at}){
    const n = Number((await client.query('SELECT COALESCE(MAX(print_no), 0) + 1 AS n FROM kv_document_print WHERE document = $1', [docId])).rows[0].n);
    await client.query(
        `INSERT INTO kv_document_print (id, document, print_no, printed_by, channel, reason, file_sha256, printed_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW(),NOW())`,
        [crypto.randomUUID(), docId, n, by, channel, reason || null, sha256 || null, (at || new Date()).toISOString()]);
    return n;
}

/** Lần cấp tiếp theo của tờ khai (0 = lần đầu, mỗi lần huỷ +1 -> hậu tố -A, -B…). */
async function nextTokhaiRevision(client, requestId){
    return Number((await client.query(
        "SELECT COUNT(*)::int AS n FROM kv_document WHERE request = $1 AND kind = 'tokhai'", [requestId])).rows[0].n);
}

/** Huỷ mọi chứng từ đang mở của yêu cầu (yêu cầu bị huỷ / sửa trước khi hàng đi — YCBS-01 §5.8). */
async function cancelOpen(client, requestId, kinds, reason){
    const docs = (await current(client, requestId)).all.filter(d => kinds.includes(d.kind) && d.status !== 'cancelled'
        && NEXT[d.kind].cancelled && NEXT[d.kind].cancelled.includes(d.status));
    for (const d of docs) await setStatus(client, d, 'cancelled', {reason});
    return docs.length;
}

/** Biên bản chênh lệch: số = BB-<mã yêu cầu>-<bước>. */
async function createBbcl(client, req, step, data, status){
    const no = `BB-${req.code}-B${step}`;
    const exist = (await client.query("SELECT * FROM kv_document WHERE kind = 'bbcl' AND no = $1", [no])).rows[0];
    if (exist) return exist;
    return insert(client, {request: req.id, kind: 'bbcl', no, status, step, data, issued_at: new Date().toISOString()});
}

module.exports = {current, insert, setStatus, logPrint, nextTokhaiRevision, cancelOpen, createBbcl, NEXT};
