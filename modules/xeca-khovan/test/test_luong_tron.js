/**
 * Bản "luồng đúng tròn" chặng 1 (22/12/2026) — phía XECA, kiểm thử đơn vị (không cần cơ sở dữ liệu):
 *   B2 nhận báo xuất kho từ "đối tác đã xác nhận" tới "tài xế XECA đã nhận việc";
 *   B3 dự phòng: không nhận ra id dòng thì đối chiếu theo mã sản phẩm (khớp đúng một dòng mới nhận, có cảnh báo);
 *   B1 tờ khai điện tử: cấp ngay khi nhận báo xuất kho, cấp lại khi báo lần n+1.
 * Dữ liệu: ba đơn kẹt trên chính thức sáng 22/12/2026 (KV1-261215-00038 / 00039, KV1-261217-00043). Đi hết luồng trên cơ sở dữ liệu
 * thật: test/it_luong_tron.js.
 */
const {describe, it, beforeEach, afterEach} = require('node:test');
const assert = require('node:assert/strict');
const sm = require('../lib/state-machine');
const ingest = require('../lib/ingest');
const tokhaiAuto = require('../lib/tokhai-auto');
const notifier = require('../lib/notifier');
const {S} = sm;

// Khối lượng một đơn vị là số GIẢ ĐỊNH, chọn để tổng khớp số thật anh Toàn nêu: 3221 = 979,6 kg; 3222 = 1.018 kg.
const ORDERS = {
    'KV1-261215-00038': {lines: [['1282409', '0516B', 200, 2.15], ['1282410', 'SP610', 60, 1.66], ['1282411', 'SP611', 180, 2.5]], kg: 979.6,
        // Lần báo của gói 2.1.0: mỗi dòng tách là một "dòng gốc" (1285257, 1287033 không có trong đơn).
        old: [['1282409', 'L1', 19], ['1285257', 'L2', 108], ['1287033', 'L3', 73], ['1282410', 'L5', 60], ['1282411', 'L6', 180]],
        code: {1282409: '0516B', 1285257: '0516B', 1287033: '0516B', 1282410: 'SP610', 1282411: 'SP611'}},
    'KV1-261215-00039': {lines: [['1282414', '0707B', 160, 1.3], ['1282415', 'SP708', 750, 1.08]], kg: 1018,
        old: [['1282414', 'L1', 149], ['1286740', 'L2', 11], ['1282415', 'L4', 750]],
        code: {1282414: '0707B', 1286740: '0707B', 1282415: 'SP708'}},
    'KV1-261217-00043': {lines: [['1284434', '0516B', 120, 2.15], ['1284433', 'SP802', 120, 1.2], ['1284432', 'SP801', 720, 0.9]], kg: 1050,
        old: [['1284434', 'L1', 104], ['1285744', 'L2', 16], ['1284433', 'L8', 120], ['1284432', 'L7', 720]],
        code: {1284434: '0516B', 1285744: '0516B', 1284433: 'SP802', 1284432: 'SP801'}},
};

function fakeClient(code, status = S.HN_ACCEPTED, extra = {}){
    const o = ORDERS[code];
    const st = {
        req: Object.assign({id: 'r-' + code, code, leg: 1, status, shipped_report_no: 0, meta: {}, source_inv_code: 'TRF'}, extra),
        lines: o.lines.map(([id, pc, qty, w], i) => ({id: 'l' + i, request: 'r-' + code, source_line_id: id, product_code: pc, product_name: pc, unit: 'thùng',
            qty, unit_weight: w, weight: qty * w, sort_order: i})),
        checkpoints: [], docs: [], inserted: [],
    };
    const client = {query: async (sql, p = []) => {
        const s = sql.replace(/\s+/g, ' ').trim();
        if (/^SELECT \* FROM kv_request WHERE source_system/.test(s)) return {rowCount: 1, rows: [st.req]};
        if (/^SELECT \* FROM kv_request_line WHERE request/.test(s) || /^SELECT id, source_line_id FROM kv_request_line/.test(s)) return {rows: st.lines};
        if (/^UPDATE kv_request_line SET/.test(s)) return {rowCount: 1, rows: []};
        if (/^INSERT INTO kv_request_line/.test(s)){ st.inserted.push(p); return {rowCount: 1, rows: []}; }
        if (/^DELETE FROM kv_request_line/.test(s)) return {rowCount: 1, rows: []};
        if (/^UPDATE kv_request SET shipped_report_no/.test(s)){ Object.assign(st.req, {shipped_report_no: p[1], total_weight: p[2], meta: JSON.parse(p[3])}); return {rowCount: 1, rows: []}; }
        if (/FROM kv_document/.test(s)) return {rows: st.docs};
        if (/^UPDATE kv_document SET status/.test(s)){ const d = st.docs.find(x => x.id === p[0]); if (d) d.status = p[1]; return {rowCount: 1, rows: []}; }
        if (/^INSERT INTO kv_checkpoint/.test(s)){ st.checkpoints.push(p); return {rowCount: 1, rows: []}; }
        throw new Error(`câu SQL chưa giả lập: ${s.slice(0, 80)}`);
    }};
    return {st, client};
}
const env = (code, lines, reportNo = 1) => ({event_type: 'transport_request.stock_shipped', event_id: '00000000-0000-4000-8000-00000000000' + reportNo,
    timestamp: new Date().toISOString(), source: 'lilog-btcom', version: 'v1',
    payload: {source_id: '5', report_no: reportNo, inventory_code: 'TRF.2612.3221', lines}});
const LILOG = {username: 'svc-lilog-btcom'};
/** Lần báo gói 2.1.0 (không mã sản phẩm) / gói 2.1.2 chưa sửa dòng gốc (có mã sản phẩm). */
const oldReport = (code, withProduct) => ORDERS[code].old.map(([id, lot, qty]) => Object.assign({source_line_id: id, lot, expired_date: '2027-06-30', qty},
    withProduct ? {product_code: ORDERS[code].code[id]} : {}));

let realEnsure;
let issued;
beforeEach(() => {
    realEnsure = tokhaiAuto.ensureQuiet;
    issued = [];
    tokhaiAuto.ensureQuiet = async (client, req) => { issued.push(req); return {doc: {no: `TK-${req.code}`}, created: true, warnings: [], missing: []}; };
});
afterEach(() => { tokhaiAuto.ensureQuiet = realEnsure; });

describe('B3 — dòng phiếu không có trong đơn: đối chiếu theo mã sản phẩm', () => {
    for (const code of Object.keys(ORDERS)){
        it(`${code}: lần báo của gói 2.1.0 (id dòng tách, không mã sản phẩm) vẫn bị từ chối, câu lỗi nêu lý do`, async () => {
            const {client} = fakeClient(code);
            await assert.rejects(ingest.handleStockShipped(client, env(code, oldReport(code, false)), LILOG), e => {
                assert.equal(e.code, 'VALIDATION');
                assert.match(String(e.details), /không thuộc đơn/);
                assert.match(String(e.details), /không kèm mã sản phẩm/);
                return true;
            });
        });

        it(`${code}: cùng lần báo nhưng có mã sản phẩm -> nhận theo dòng cùng mã, gộp về dòng gốc, có cảnh báo; khối lượng ${ORDERS[code].kg} kg`, async () => {
            const {client, st} = fakeClient(code);
            const r = await ingest.handleStockShipped(client, env(code, oldReport(code, true)), LILOG);
            assert.equal(r.status, S.HN_ACCEPTED);
            assert.equal(r.warnings.length, ORDERS[code].old.length - ORDERS[code].lines.length, 'mỗi dòng tách một cảnh báo');
            assert.match(r.warnings[0], /nhận theo mã sản phẩm/);
            assert.equal(r.notify.reason, r.warnings.join('; '));
            assert.equal(st.req.shipped_report_no, 1);
            assert.equal(Math.round(Number(st.req.total_weight) * 1000) / 1000, ORDERS[code].kg);
            // Mọi dòng theo lô đều mang id dòng GỐC của đơn.
            const origins = new Set(ORDERS[code].lines.map(l => l[0]));
            const written = st.inserted.map(p => String(p.find(v => typeof v === 'string' && /^\d+:/.test(v))).split(':')[0]);
            assert.ok(written.length >= 1 && written.every(id => origins.has(id)), JSON.stringify(written));
        });
    }

    it('mã sản phẩm không có trong đơn, hoặc có ở 2 dòng của đơn: từ chối và nói rõ', async () => {
        const {client} = fakeClient('KV1-261215-00039');
        await assert.rejects(ingest.handleStockShipped(client, env('KV1-261215-00039', [{source_line_id: '999', lot: 'L1', qty: 1, product_code: 'KHAC'}]), LILOG),
            e => /mã sản phẩm KHAC không có trong đơn/.test(String(e.details)));
        const two = fakeClient('KV1-261215-00039');
        two.st.lines[1].product_code = '0707B';
        await assert.rejects(ingest.handleStockShipped(two.client, env('KV1-261215-00039', [{source_line_id: '999', lot: 'L1', qty: 1, product_code: '0707B'}]), LILOG),
            e => /có ở 2 dòng của đơn/.test(String(e.details)));
    });

    it('lần báo đúng dòng gốc (gói 2.1.2): nhận, không cảnh báo', async () => {
        const {client} = fakeClient('KV1-261215-00038');
        const r = await ingest.handleStockShipped(client, env('KV1-261215-00038', [
            {source_line_id: '1282409', lot: 'L1', qty: 19, product_code: '0516B'}, {source_line_id: '1282409', lot: 'L2', qty: 108, product_code: '0516B'},
            {source_line_id: '1282409', lot: 'L3', qty: 73, product_code: '0516B'}, {source_line_id: '1282410', lot: 'L5', qty: 60, product_code: 'SP610'},
            {source_line_id: '1282411', lot: 'L6', qty: 180, product_code: 'SP611'}]), LILOG);
        assert.deepEqual(r.warnings, []);
        assert.equal(r.notify.reason, undefined);
    });
});

describe('B2 — nhận và giữ báo xuất kho trước khi tài xế XECA nhận việc', () => {
    const report = [{source_line_id: '1282414', lot: 'L1', qty: 160}, {source_line_id: '1282415', lot: 'L4', qty: 750}];
    for (const status of [S.CONFIRMED, S.SCHEDULED, S.HN_ASSIGNED, S.HN_ACCEPTED]){
        it(`nhận ở "${sm.STATUS_TEXT[status]}", trạng thái đơn không đổi`, async () => {
            const {client, st} = fakeClient('KV1-261215-00039', status);
            const r = await ingest.handleStockShipped(client, env('KV1-261215-00039', report), LILOG);
            assert.equal(r.status, status);
            assert.equal(st.req.shipped_report_no, 1);
            // Đơn đã có báo xuất kho thì Lilog không sửa / huỷ được nữa (như trước).
            assert.equal(sm.isLocked(1, status, st.req), true);
        });
    }
    for (const status of [S.WAITING_CONFIRM, S.REJECTED, S.PICKED_UP, S.CLOSED]){
        it(`từ chối ở "${sm.STATUS_TEXT[status]}"`, async () => {
            const {client} = fakeClient('KV1-261215-00039', status);
            await assert.rejects(ingest.handleStockShipped(client, env('KV1-261215-00039', report), LILOG),
                e => e.code === 'LOCKED' && /từ khi đối tác đã xác nhận tới trước khi tài xế XECA nhận hàng/.test(String(e.details)));
        });
    }
});

describe('B1 — tờ khai điện tử: XECA tự cấp khi nhận báo xuất kho', () => {
    const report = qty => [{source_line_id: '1282414', lot: 'L1', qty}, {source_line_id: '1282415', lot: 'L4', qty: 750}];

    it('cấp ngay ở lần báo đầu (kể cả khi tài xế chưa nhận việc), số tờ khai ghi vào mốc bước 7', async () => {
        const {client, st} = fakeClient('KV1-261215-00039', S.CONFIRMED);
        await ingest.handleStockShipped(client, env('KV1-261215-00039', report(160)), LILOG);
        assert.equal(issued.length, 1);
        assert.equal(issued[0].shipped_report_no, 1, 'cấp theo số liệu của lần báo vừa nhận');
        const meta = JSON.parse(st.checkpoints[0].find(v => typeof v === 'string' && v.startsWith('{')));
        assert.equal(meta.tokhai_no, 'TK-KV1-261215-00039');
        assert.equal(meta.early, true);
    });

    it('báo lần n+1: huỷ tờ khai đang có rồi cấp lại', async () => {
        const {client, st} = fakeClient('KV1-261215-00039', S.HN_ACCEPTED, {shipped_report_no: 1});
        st.docs.push({id: 'd1', kind: 'tokhai', no: 'TK-1', status: 'issued', created_at: new Date()});
        await ingest.handleStockShipped(client, env('KV1-261215-00039', report(159), 2), LILOG);
        assert.equal(st.docs[0].status, 'cancelled');
        assert.equal(issued.length, 1);
    });

    it('cấp tờ khai lỗi không làm hỏng việc nhận báo xuất kho; thiếu cấu hình thì cảnh báo vận hành', async () => {
        tokhaiAuto.ensureQuiet = realEnsure; // đường thật: cơ sở dữ liệu giả không có bảng cấu hình -> cấp lỗi, hoàn về điểm lưu
        const {client, st} = fakeClient('KV1-261215-00039');
        const r = await ingest.handleStockShipped(client, env('KV1-261215-00039', report(160)), LILOG);
        assert.equal(st.req.shipped_report_no, 1);
        assert.match(r.warnings[0], /Chưa cấp được tờ khai điện tử/);
        tokhaiAuto.ensureQuiet = async () => ({doc: {no: 'TK-9'}, created: true, warnings: [], missing: ['Người nhận: thiếu địa chỉ']});
        const b = fakeClient('KV1-261215-00039');
        const r2 = await ingest.handleStockShipped(b.client, env('KV1-261215-00039', report(160)), LILOG);
        assert.match(r2.warnings[0], /Tờ khai TK-9 còn thiếu thông tin: Người nhận: thiếu địa chỉ/);
    });

    it('cấp tờ khai lỗi VÀ hoàn về điểm lưu cũng lỗi: ghi nhật ký mức error kèm mã yêu cầu, vẫn trả {doc: null, error}', async () => {
        const logs = [];
        const client = {query: async sql => {
            if (/^SAVEPOINT/.test(sql)) return {rows: []};
            if (/^ROLLBACK TO SAVEPOINT/.test(sql)) throw new Error('mất kết nối');
            throw new Error('bảng cấu hình lỗi');
        }};
        const r = await realEnsure(client, {id: 'r-39', code: 'KV1-261215-00039'}, {error: (...a) => logs.push(a)});
        assert.equal(r.doc, null);
        assert.equal(r.error, 'bảng cấu hình lỗi');
        assert.equal(logs.length, 1);
        assert.deepEqual([logs[0][0].code, logs[0][0].request_id, logs[0][0].err, logs[0][0].cause], ['KV1-261215-00039', 'r-39', 'mất kết nối', 'bảng cấu hình lỗi']);
        assert.match(logs[0][1], /không hoàn về được điểm lưu/);
    });

    it('tin báo vận hành: "đã cấp tờ khai điện tử", kèm dòng CẢNH BÁO khi có', () => {
        assert.match(notifier.ACTION_TEXT.lilog_shipped, /đã cấp tờ khai điện tử/);
        const msg = notifier.formatMessage({code: 'KV1-261215-00038', action: 'lilog_shipped', step: 7, to_status: S.HN_ACCEPTED, actor: 'svc',
            reason: 'Dòng phiếu 1285257 không có trong đơn — nhận theo mã sản phẩm 0516B (dòng 1282409)'}, null);
        assert.match(msg, /CẢNH BÁO: Dòng phiếu 1285257 không có trong đơn/);
        assert.ok(!/chờ in tờ khai/.test(msg));
    });

    it('bước 7 không còn hai điều kiện "Chưa có tờ khai gửi hàng" và "Bắt buộc ảnh tờ khai đã ký"', () => {
        const lines = [{id: 'a', qty: 5, product_code: 'X', lot: 'L'}];
        const r = sm.getAction(1, 'pick_up').guard({leg: 1, status: S.HN_ACCEPTED, shipped_report_no: 1, meta: {}},
            {lines: [{request_line: 'a', qty: 5}], photos: [{url: 'x', kind: 'goods'}]}, {lines, ref_qty: new Map(), docs: {}, now: new Date()}, {});
        assert.deepEqual(r.errors, []);
    });
});
