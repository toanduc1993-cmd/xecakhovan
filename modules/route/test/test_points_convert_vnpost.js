const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtCustomerExt = require('../models/rt.customer.ext');
const { mapConvertRow, CONVERT_HEADER_ALIASES } = require('../lib/points_convert_template');

/** 08/09 — Import CHUYỂN LOẠI điểm bán đã có (BTNET) sang VNPOST + Mã điểm VNPOST. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
const dom = (d, field, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === field && (!op || x[1] === op)) || [])[2];

function makeExt(fx) {
    fx.exts = fx.exts || [];
    fx.writes = [];
    fx.logs = [];
    const models = {
        'wh.customer': { first: async (d) => (fx.customers || []).find((c) => c.code === dom(d, 'code', '=')) || null },
        role: { search: async (d) => { const ids = dom(d, 'id', 'IN') || []; return [{ id: 1, name: 'Administrator' }, { id: 5, name: 'Master data' }].filter((r) => ids.includes(r.id)); } },
    };
    const db = {
        pool: {}, app: { logger, getContext: () => ({}) },
        log: async (actor, action, cat, data) => { fx.logs.push({ action, data }); },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
    const m = new RtCustomerExt(db);
    m.context = { user: Object.assign({ id: 1, username: 'asm', admin: true }, fx.user || {}) };
    m.search = async (d) => {
        if (dom(d, 'pos_type', '=') === 'vnpost') return fx.exts.filter((e) => e.pos_type === 'vnpost' && e.external_code);
        return fx.exts;
    };
    m.first = async (d) => {
        const cid = dom(d, 'customer', '=');
        if (cid != null) {
            const ec = dom(d, 'external_code', '=');
            if (ec) return fx.exts.find((e) => e.external_code === ec && e.pos_type === 'vnpost' && e.customer !== dom(d, 'customer', '<>')) || null;
            return fx.exts.find((e) => e.customer === cid) || null;
        }
        const ec = dom(d, 'external_code', '=');
        if (ec) return fx.exts.find((e) => e.external_code === ec && e.pos_type === 'vnpost' && e.customer !== dom(d, 'customer', '<>')) || null;
        return null;
    };
    m.write = async (a) => { fx.writes.push(a); return Object.assign({ id: a.id || 99 }, a); };
    m._fx = fx;
    return m;
}
const CUSTS = [{ id: 10, code: '000010', name: 'BĐTP Hà Nội' }, { id: 16, code: '000016', name: 'BĐT Hưng Yên' }, { id: 17, code: '000017', name: 'BĐT Hải Dương' }, { id: 18, code: '000018', name: 'BĐTP Hải Phòng' }];

describe('convert_to_vnpost — dry-run phân loại từng dòng', () => {
    it('BTNET→convert (có/không mã); đã VNPOST cùng mã→skip; đã VNPOST mã khác→update; KH lạ / mã sai / mã trùng hệ thống / trùng file / Mã KH lặp → invalid; KHÔNG ghi', async () => {
        const m = makeExt({
            customers: CUSTS,
            exts: [{ id: 1, customer: 10, pos_type: 'btnet' }, { id: 2, customer: 16, pos_type: 'vnpost', external_code: '100016' }, { id: 3, customer: 17, pos_type: 'vnpost', external_code: '100017' }],
        });
        const r = await m.convert_to_vnpost({ dryRun: true, rows: [
            { code: '000010', external_code: '100010' },   // convert
            { code: '000018', external_code: '' },         // convert, chưa có mã (KH chưa có ext)
            { code: '000016', external_code: '100016' },   // skip
            { code: '000017', external_code: '200017' },   // update
            { code: 'XXX', external_code: '100099' },      // KH lạ
            { code: '000010', external_code: '1' },        // Mã KH lặp
            { code: '000018', external_code: '12345' },    // (lặp) → invalid lặp trước khi xét mã
            { code: '', external_code: '100050' },         // thiếu mã KH
        ] });
        assert.deepEqual(r.summary, { total: 8, convert: 2, update: 1, skip: 1, invalid: 4 });
        assert.deepEqual(r.preview.map((p) => p.status), ['convert', 'convert', 'skip', 'update', 'invalid', 'invalid', 'invalid', 'invalid']);
        assert.match(r.preview[1].message, /chưa có mã/);
        assert.match(r.preview[3].message, /100017 → 200017/);
        assert.match(r.preview[4].message, /Không tìm thấy/);
        assert.equal(r.preview[0].name, 'BĐTP Hà Nội');
        assert.deepEqual(m._fx.writes, []);
        // mã đã dùng cho điểm khác / trùng trong file / sai định dạng
        const r2 = await m.convert_to_vnpost({ dryRun: true, rows: [{ code: '000010', external_code: '100016' }, { code: '000018', external_code: '300000' }, { code: '000017', external_code: '300000' }, { code: '000016', external_code: 'ABC' }] });
        assert.deepEqual(r2.preview.map((p) => p.status), ['invalid', 'convert', 'invalid', 'invalid']);
        assert.match(r2.preview[0].message, /đã dùng cho điểm bán khác/);
        assert.match(r2.preview[2].message, /trùng trong file/);
        assert.match(r2.preview[3].message, /6 chữ số/);
    });
    it('ghi thật: convert/update qua upsert_by_customer với pos_type vnpost + external_code; skip không ghi; lỗi dòng → errors, dòng khác vẫn ghi; có sys_log', async () => {
        const m = makeExt({
            customers: CUSTS,
            exts: [{ id: 1, customer: 10, pos_type: 'btnet' }, { id: 2, customer: 16, pos_type: 'vnpost', external_code: '100016' }, { id: 3, customer: 17, pos_type: 'vnpost', external_code: '100017' }],
        });
        const r = await m.convert_to_vnpost({ rows: [
            { code: '000010', external_code: '100010' }, { code: '000018' }, { code: '000016', external_code: '100016' }, { code: '000017', external_code: '200017' }, { code: 'XXX' },
        ] });
        assert.deepEqual([r.converted, r.updated, r.skipped], [2, 1, 1]);
        assert.deepEqual(r.errors.map((e) => e.code), ['XXX']);
        assert.deepEqual(m._fx.writes.map((w) => [w.customer, w.id, w.pos_type, w.external_code]), [[10, 1, 'vnpost', '100010'], [18, undefined, 'vnpost', null], [17, 3, 'vnpost', '200017']]);
        assert.equal(m._fx.writes[1].status, 'active'); // INSERT ext mới → upsert bù status
        assert.equal(m._fx.logs.length, 3);
    });
});

describe('convert_to_vnpost — chỉ Admin (cờ admin HOẶC nhóm quyền Administrator)', () => {
    it('quản lý không phải admin, không thuộc nhóm Administrator → ném lỗi, không ghi; admin=false nhưng roles có Administrator → qua', async () => {
        const m = makeExt({ customers: CUSTS, exts: [], user: { admin: false, roles: [5] } });
        await assert.rejects(() => m.convert_to_vnpost({ dryRun: true, rows: [{ code: '000010' }] }), /chỉ dành cho Admin/);
        assert.deepEqual(m._fx.writes, []);
        const m2 = makeExt({ customers: CUSTS, exts: [], user: { admin: false, roles: [1, 5] } }); // linhht trên lab: admin=f, roles {1}
        const r = await m2.convert_to_vnpost({ dryRun: true, rows: [{ code: '000010' }] });
        assert.equal(r.summary.convert, 1);
        const m3 = makeExt({ customers: CUSTS, exts: [], user: { admin: false } }); // không có roles
        await assert.rejects(() => m3.convert_to_vnpost({ dryRun: true, rows: [{ code: '000010' }] }), /chỉ dành cho Admin/);
    });
});

describe('mapConvertRow — alias header, dòng trống', () => {
    it('nhận Mã KH / Mã khách hàng, Mã điểm VNPOST / Mã VNPOST; số Excel → chuỗi; dòng trống → null', () => {
        assert.deepEqual(mapConvertRow({ 'Mã khách hàng': ' 000010 ', 'Mã VNPOST': 100010 }), { code: '000010', external_code: '100010' });
        assert.deepEqual(mapConvertRow({ 'Mã KH': '000010' }), { code: '000010', external_code: '' });
        assert.equal(mapConvertRow({ 'Mã KH': '', 'Mã điểm VNPOST': '' }), null);
        assert.ok('Mã điểm VNPOST' in CONVERT_HEADER_ALIASES);
    });
});
