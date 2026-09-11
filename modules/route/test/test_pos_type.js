const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtCustomerExt = require('../models/rt.customer.ext');
const ctrl = require('../controller');
const { normalizePosType, posTypeLabel, normalizeExternalCode, buildPointRows, splitCustomerFields, EXT_FIELDS } = require('../lib/points');
const { mapRecord, templateHeaders } = require('../lib/import_points');
const { shapeCustomer } = require('../lib/sync');

/** C2 (đợt 2) — Loại điểm bán BTNET/VNPOST: pos_type + external_code, 2 lối vào, import VNPOST. */
const logger = { info() {}, debug() {}, warn() {}, error() {} };
function baseDb(models = {}) {
    return {
        pool: {}, app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
}
const dom = (d, field, op) => ((d || []).filter(Array.isArray).find((x) => x[0] === field && (!op || x[1] === op)) || [])[2];

describe('C2 · lib/points — chuẩn hoá loại điểm bán + mã VNPOST', () => {
    it('normalizePosType: rỗng/lạ → btnet; "VNPOST"/" vnpost " → vnpost', () => {
        for (const v of [null, undefined, '', 'abc', 'BTNET', 0]) assert.equal(normalizePosType(v), 'btnet');
        assert.equal(normalizePosType(' VNPOST '), 'vnpost');
        assert.equal(posTypeLabel('vnpost'), 'VNPOST');
        assert.equal(posTypeLabel(null), 'BTNET');
    });
    it('normalizeExternalCode: rỗng → null; 6 số → giữ; 6 số + hậu tố (.HA / HA / -01) → in hoa; khác → lỗi', () => {
        assert.equal(normalizeExternalCode(' 445250.ha '), '445250.HA');
        assert.equal(normalizeExternalCode('000010HA'), '000010HA');
        assert.equal(normalizeExternalCode('445250-01'), '445250-01');
        assert.throws(() => normalizeExternalCode('1234567'), /6 chữ số/); // hậu tố liền toàn số → không hợp lệ
        assert.throws(() => normalizeExternalCode('445250.'), /6 chữ số/);
        assert.equal(normalizeExternalCode(''), null);
        assert.equal(normalizeExternalCode(null), null);
        assert.equal(normalizeExternalCode(' 012345 '), '012345');
        for (const bad of ['12345', '12a456', 'ABCDEF']) assert.throws(() => normalizeExternalCode(bad), /6 chữ số/);
    });
    it('EXT_FIELDS có pos_type/external_code → splitCustomerFields đưa về ext; buildPointRows có cột + _ext', () => {
        assert.ok(EXT_FIELDS.includes('pos_type') && EXT_FIELDS.includes('external_code'));
        const { ext } = splitCustomerFields({ pos_type: 'vnpost', external_code: '123456', name: 'A' });
        assert.deepEqual(ext, { pos_type: 'vnpost', external_code: '123456' });
        const [r] = buildPointRows([{ id: 5, code: 'KH5', name: 'A' }], { extByCustomer: { 5: { pos_type: 'vnpost', external_code: '123456' } } });
        assert.equal(r['Loại điểm bán'], 'VNPOST');
        assert.equal(r['Mã điểm VNPOST'], '123456');
        assert.equal(r._ext.pos_type, 'vnpost');
        const [b] = buildPointRows([{ id: 6, code: 'KH6', name: 'B' }], {});
        assert.equal(b['Loại điểm bán'], 'BTNET'); // không có ext ⇒ btnet
        assert.equal(b._ext.external_code, '');
    });
    it('sync.shapeCustomer mang pos_type (mặc định btnet) + external_code', () => {
        assert.equal(shapeCustomer({ id: 1, code: 'K', name: 'N' }).pos_type, 'btnet');
        const c = shapeCustomer({ id: 1, code: 'K', name: 'N', pos_type: 'vnpost', external_code: '123456' });
        assert.equal(c.pos_type, 'vnpost');
        assert.equal(c.external_code, '123456');
    });
    it('import_points.mapRecord đọc "Mã điểm VNPOST" (không cần Mã KH); mẫu vnpost: cột 1 = Mã điểm VNPOST, KHÔNG có Mã khách hàng', () => {
        const r = mapRecord({ 'Mã khách hàng': 'KH1', 'Khách hàng': 'A', 'Mã điểm VNPOST': '123456' });
        assert.equal(r.external_code, '123456');
        assert.equal(mapRecord({ 'Khách hàng': 'A', 'Mã điểm VNPOST': '123456' }).external_code, '123456'); // 08/09: chỉ mã điểm cũng nhận
        assert.equal(templateHeaders('vnpost')[0], 'Mã điểm VNPOST');
        assert.ok(!templateHeaders('vnpost').includes('Mã khách hàng'));
        assert.ok(!templateHeaders('btnet').includes('Mã điểm VNPOST'));
    });
});

describe('C2 · rt.customer.ext._validate_pos_fields (save_full/create_full)', () => {
    function make(fx) {
        const m = new RtCustomerExt(baseDb({}));
        m.context = { user: { id: 7 } };
        m.first = async (d) => { fx._dom = d; return fx.dup || null; };
        return m;
    }
    it('vnpost + mã 6 số + không trùng → giữ; kiểm trùng loại trừ chính KH', async () => {
        const fx = {}; const m = make(fx);
        const d = await m._validate_pos_fields({ pos_type: 'VNPOST', external_code: ' 123456 ' }, 9, null);
        assert.deepEqual(d, { pos_type: 'vnpost', external_code: '123456' });
        assert.deepEqual(fx._dom, [['external_code', '=', '123456'], ['pos_type', '=', 'vnpost'], ['customer', '<>', 9]]);
    });
    it('trùng mã với điểm vnpost khác → lỗi rõ', async () => {
        const m = make({ dup: { customer: 3 } });
        await assert.rejects(() => m._validate_pos_fields({ pos_type: 'vnpost', external_code: '123456' }, 9, null), /đã dùng cho điểm bán #3/);
    });
    it('btnet gửi kèm mã → lỗi; btnet gửi mã rỗng → null; không gửi pos_type → dùng loại hiện có', async () => {
        const m = make({});
        await assert.rejects(() => m._validate_pos_fields({ pos_type: 'btnet', external_code: '123456' }, 9, null), /chỉ dùng cho điểm bán loại VNPOST/);
        assert.deepEqual(await m._validate_pos_fields({ pos_type: 'btnet', external_code: '' }, 9, null), { pos_type: 'btnet', external_code: null });
        // đổi vnpost→btnet KHÔNG gửi external_code (form ẩn ô mã) → vẫn null hoá mã cũ
        assert.deepEqual(await m._validate_pos_fields({ pos_type: 'btnet' }, 9, 'vnpost'), { pos_type: 'btnet', external_code: null });
        assert.deepEqual(await m._validate_pos_fields({ external_code: '654321' }, 9, 'vnpost'), { external_code: '654321' });
        await assert.rejects(() => m._validate_pos_fields({ external_code: '654321' }, 9, null), /chỉ dùng cho/);
        assert.deepEqual(await m._validate_pos_fields({ area: 'x' }, 9, null), { area: 'x' }); // không đụng
    });
});

describe('C2 · points(pos_type) lọc 2 lối vào + overlay_coords gắn pos_type', () => {
    function makePoints(fx) {
        const spy = {};
        const m = new RtCustomerExt(baseDb({
            'wh.customer': { search: async (d) => { spy.domains = d; return []; }, count: async () => 0 },
        }));
        m.context = { user: { id: 7 } };
        m.search = async (d) => {
            if (dom(d, 'pos_type', '=') === 'vnpost') return (fx.vnpost || []).map((id) => ({ customer: id }));
            if (dom(d, 'status', '=') === 'inactive') return [];
            return [];
        };
        m._spy = spy;
        return m;
    }
    it('vnpost → id IN tập vnpost; không có điểm vnpost → rỗng ngay', async () => {
        const m = makePoints({ vnpost: [5, 6] });
        await m.points({ pos_type: 'vnpost' });
        assert.deepEqual(dom(m._spy.domains, 'id', 'IN'), [5, 6]);
        const empty = makePoints({ vnpost: [] });
        assert.deepEqual(await empty.points({ pos_type: 'vnpost' }), { rows: [], total: 0, limit: 50, offset: 0 });
    });
    it('btnet (mặc định) → NOT IN tập vnpost; all → không lọc', async () => {
        const m = makePoints({ vnpost: [5] });
        await m.points({});
        const d = m._spy.domains;
        const i = d.findIndex((x) => x === '!');
        assert.ok(i >= 0 && d[i + 1][0] === 'id' && d[i + 1][1] === 'IN', 'btnet = phần bù vnpost');
        const all = makePoints({ vnpost: [5] });
        await all.points({ pos_type: 'all' });
        assert.ok(!all._spy.domains.some((x) => Array.isArray(x) && x[0] === 'id'));
    });
    it('overlay_coords: KH có ext vnpost → pos_type/external_code; KH không có ext → btnet/null', async () => {
        const m = new RtCustomerExt(baseDb({}));
        m.context = { user: { id: 7 } };
        m.search = async () => [{ customer: 1, pos_type: 'vnpost', external_code: '123456', lat: 21, lng: 105 }, { customer: 3, pos_type: 'btnet', external_code: '999999' }];
        const rows = [{ id: 1 }, { id: 2 }, { id: 3 }];
        await m.overlay_coords(rows);
        assert.equal(rows[2].external_code, null); // btnet còn mã cũ trong DB → KHÔNG đẩy xuống App
        assert.equal(rows[0].pos_type, 'vnpost');
        assert.equal(rows[0].external_code, '123456');
        assert.equal(rows[0].address_lat, 21);
        assert.equal(rows[1].pos_type, 'btnet');
        assert.equal(rows[1].external_code, null);
    });
});

describe('C2 · import_points(pos_type="vnpost") — tự gán loại, bắt buộc Mã điểm VNPOST 6 số, không trùng', () => {
    function makeImport(fx) {
        const spy = { custWrites: [], extWrites: [] };
        const m = new RtCustomerExt(baseDb({
            'wh.customer': {
                first: async (d) => ((fx.byCode || {})[d[0][2]] || null),
                write: async (a) => { spy.custWrites.push(a); return Object.assign({ id: 100 + spy.custWrites.length }, a); },
            },
            'res.address': { find_or_create: async () => ({ id: 55, lat: 21, lng: 105 }) },
            'res.setting': { readStr: async () => null },
            'sale.customer.group': { first: async () => ({ id: 3 }), write: async () => ({ id: 3 }) },
        }));
        m.context = { user: { id: 7 } };
        m.pool = { query: async (q) => { const t = typeof q === 'string' ? q : q.text; return /parent IS NULL/.test(t) ? { rows: [{ id: 1, name: 'Hà Nội' }] } : { rows: [{ id: 12, name: 'Mễ Trì' }] }; } };
        m.search = async (d) => (dom(d, 'pos_type', '=') === 'vnpost' ? (fx.existingVn || []).map((c) => ({ external_code: c })) : []);
        m.write = async (a) => { spy.extWrites.push(a); return { id: 1 }; };
        m.first = async () => null;
        m._spy = spy;
        return m;
    }
    const hn = { province: 'Hà Nội', ward: 'Mễ Trì', line1: '14 Mễ Trì' };
    const ROWS = [
        Object.assign({ code: 'V1', name: 'BĐ xã A', external_code: '100001' }, hn),
        Object.assign({ code: 'V2', name: 'BĐ xã B', external_code: '' }, hn),          // thiếu mã
        Object.assign({ code: 'V3', name: 'BĐ xã C', external_code: '12' }, hn),        // sai định dạng
        Object.assign({ code: 'V4', name: 'BĐ xã D', external_code: '999999' }, hn),    // trùng DB
        Object.assign({ code: 'V5', name: 'BĐ xã E', external_code: '100001' }, hn),    // trùng trong file
    ];
    it('dryRun: 1 tạo, 4 invalid (thiếu/sai/trùng DB/trùng file) — KHÔNG ghi', async () => {
        const m = makeImport({ existingVn: ['999999'] });
        const r = await m.import_points({ rows: ROWS, dryRun: true, pos_type: 'vnpost' });
        assert.equal(r.summary.create, 1);
        assert.equal(r.summary.invalid, 4);
        assert.match(r.preview.find((p) => p.code === 'V2').message, /Thiếu Mã điểm VNPOST/);
        assert.match(r.preview.find((p) => p.code === 'V3').message, /6 chữ số/);
        assert.match(r.preview.find((p) => p.code === 'V4').message, /đã tồn tại/);
        assert.match(r.preview.find((p) => p.code === 'V5').message, /đã tồn tại/);
        assert.equal(m._spy.custWrites.length, 0);
    });
    it('ghi thật (08/09): Mã KH = Mã điểm VNPOST (cột Mã khách hàng trong file bị bỏ qua); ext pos_type=vnpost + external_code', async () => {
        const m = makeImport({ existingVn: [] });
        const r = await m.import_points({ rows: [ROWS[0]], pos_type: 'vnpost' });
        assert.equal(r.created, 1);
        assert.equal(m._spy.extWrites[0].pos_type, 'vnpost');
        assert.equal(m._spy.extWrites[0].external_code, '100001');
        assert.equal(m._spy.custWrites[0].code, '100001'); // KHÔNG lấy 'V1', KHÔNG sinh mã hệ thống
        // file chỉ có Mã điểm VNPOST (mẫu mới) → vẫn tạo, mã = mã điểm; mã điểm đã là Mã KH của KH khác → "Trùng mã" bỏ qua
        const m2 = makeImport({ existingVn: [], byCode: { '100002': { id: 9, code: '100002' } } });
        const r2 = await m2.import_points({ rows: [Object.assign({ name: 'BĐ F', external_code: '100003.HA' }, hn), Object.assign({ name: 'BĐ G', external_code: '100002' }, hn)], pos_type: 'vnpost' });
        assert.equal(r2.created, 1);
        assert.equal(r2.skipped, 1);
        assert.equal(m2._spy.custWrites[0].code, '100003.HA');
    });
    it('lối vào BTNET (không pos_type) → ext pos_type=btnet, external_code=null, không đòi mã', async () => {
        const m = makeImport({});
        const r = await m.import_points({ rows: [Object.assign({ code: 'K1', name: 'A' }, hn)] });
        assert.equal(r.created, 1);
        assert.equal(m._spy.extWrites[0].pos_type, 'btnet');
        assert.equal(m._spy.extWrites[0].external_code, null);
    });
});

describe('C2 · controller.points / points_vnpost — 2 lối vào cùng view', () => {
    function makeCtx(params, query) {
        let rendered = null;
        const req = { required: () => {}, allowTo: () => true, params: params || {}, query: query || {}, db: { getModel: () => ({ readStr: async () => 'K' }) } };
        const res = { render: (v, d) => { rendered = { v, d }; } };
        return { req, res, next: (e) => { throw e; }, get rendered() { return rendered; } };
    }
    it('mặc định btnet; /points/vnpost → vnpost; ?pos_type=vnpost → vnpost', async () => {
        const a = makeCtx(); await ctrl.points(a.req, a.res, a.next);
        assert.equal(a.rendered.v, 'route:points'); assert.equal(a.rendered.d.pos_type, 'btnet');
        const b = makeCtx(); await ctrl.points_vnpost(b.req, b.res, b.next);
        assert.equal(b.rendered.d.pos_type, 'vnpost');
        const c = makeCtx({}, { pos_type: 'vnpost' }); await ctrl.points(c.req, c.res, c.next);
        assert.equal(c.rendered.d.pos_type, 'vnpost');
    });
});
