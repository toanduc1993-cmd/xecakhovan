const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const RtCustomerExt = require('../models/rt.customer.ext');
const RtMobile = require('../models/rt.mobile');
const RtCustomerDraft = require('../models/rt.customer.draft');

const logger = { info() {}, debug() {}, warn() {}, error() {} };

/**
 * "Chạm DB thật hơn": KHÔNG mock this.write — chạy validate + _write thật của core,
 * chỉ mock pool. Đây là lớp bug PHẦN B: validate ném `Trường "..." là bắt buộc` khi
 * INSERT thiếu required (status / coords_untrusted) — mock this.write che mất hoàn toàn.
 */
function makeRealExt(models = {}, fx = {}) {
    const spy = { sql: [] };
    const db = {
        pool: {
            query: async (q) => {
                const text = typeof q === 'string' ? q : q.text;
                spy.sql.push({ text, values: (typeof q === 'object' && q.values) || [] });
                if (/^INSERT INTO rt_customer_ext/.test(text)) return { rows: [{ id: 501 }], rowCount: 1 };
                if (/^UPDATE rt_customer_ext/.test(text)) return { rows: [{ id: fx.extId || 501 }], rowCount: 1 };
                if (/^INSERT INTO sys_log/.test(text)) return { rows: [{ id: 1 }], rowCount: 1 };
                // _write UPDATE path đọc lại bản ghi để kiểm "đúng 1 dòng" — trả bản ghi hiện có
                if (/FROM rt_customer_ext/.test(text)) return { rows: fx.existingExt ? [fx.existingExt] : [], rowCount: fx.existingExt ? 1 : 0 };
                return { rows: [], rowCount: 0 };
            },
        },
        publish: () => {},
        log: () => {}, // core _write ghi sys_log qua db.log
        app: { logger, getContext: () => ({}) },
        getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; },
    };
    const m = new RtCustomerExt(db);
    m.context = { user: { id: 7, username: 'admin' } };
    // sys_log tự động của core → cho phép ghi
    m._spy = spy;
    if (fx.existingExt !== undefined) m.first = async () => fx.existingExt;
    return m;
}
const SEG = {
    'res.setting': { readStr: async () => JSON.stringify({ N3: ['BTNETSHOP'] }), readInt: async (k, d) => d },
    'sale.customer.group': { first: async () => ({ id: 3, code: 'BTNETSHOP' }), search: async () => [{ id: 3, code: 'BTNETSHOP' }] },
    'sale.customer.group.member': { search: async () => [], write: async (a) => a, remove: async () => 1 },
};

describe('PHẦN B · upsert ext — INSERT phải tự có status + coords_untrusted', () => {
    it('🔺 TÁI HIỆN BUG APPROVE: save_full cho KH CHƯA có dòng ext → KHÔNG còn ném "Trường ... là bắt buộc"', async () => {
        const m = makeRealExt(Object.assign({ 'wh.customer': { first: async () => null, write: async (a) => a } }, SEG), { existingExt: null });
        // đúng payload draft #4 trên lab: { contact_name, segment }
        await m.save_full({ customer: 8394, contact_name: 'Hehe', segment: 'N3' });
        const ins = m._spy.sql.find((q) => /^INSERT INTO rt_customer_ext/.test(q.text));
        assert.ok(ins, 'phải INSERT dòng ext mới');
        assert.match(ins.text, /status/);
        assert.match(ins.text, /coords_untrusted/); // ← thiếu cái này là "Trường \"Toạ độ không đáng tin\" là bắt buộc"
    });
    it('upsert_by_customer: UPDATE không đụng status/coords_untrusted hiện có (không hồi sinh KH inactive)', async () => {
        const m = makeRealExt({}, { existingExt: { id: 44, customer: 5, status: 'inactive' }, extId: 44 });
        await m.upsert_by_customer(5, { lat: 21, lng: 105 });
        const up = m._spy.sql.find((q) => /^UPDATE rt_customer_ext/.test(q.text));
        assert.ok(up, 'phải UPDATE');
        assert.doesNotMatch(up.text, /status=/); // giữ nguyên inactive
        assert.doesNotMatch(up.text, /coords_untrusted=/);
    });
    it('upsert_by_customer: INSERT tự thêm status=active + coords_untrusted=false', async () => {
        const m = makeRealExt({}, { existingExt: null });
        await m.upsert_by_customer(5, { zalo_phone: '0912' });
        const ins = m._spy.sql.find((q) => /^INSERT INTO rt_customer_ext/.test(q.text));
        assert.match(ins.text, /status/);
        assert.match(ins.text, /coords_untrusted/);
    });
});

describe('PHẦN B · 3 chỗ quên — chạy qua upsert (KH chưa có ext vẫn ghi được)', () => {
    it('update_customer_coords: KH CHƯA có ext → thành công, ext mới status=active', async () => {
        const extReal = makeRealExt({}, { existingExt: null });
        const models = {
            'rt.customer.ext': extReal,
            'rt.route.assignment': { search: async () => [{ saleman: 7, route: 10, from_date: null, to_date: null }] },
            'rt.route.line': { first: async () => ({ id: 1, route: 10, customer: 5, active: true }) },
            'rt.visit': { first: async () => ({ id: 9 }) },
            'res.setting': { readInt: async (k, d) => d },
            'wh.customer': { search: async () => [{ id: 5 }] },
            'sys.log': { write: async () => ({}) },
        };
        const m = new RtMobile({ pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } });
        m.context = { user: { id: 7, username: 'cvkd1' } };
        const r = await m.update_customer_coords({ client_uuid: 'u1', customer: 5, lat: 21, lng: 105, accuracy_m: 10 });
        assert.equal(r.ok, true);
        const ins = extReal._spy.sql.find((q) => /^INSERT INTO rt_customer_ext/.test(q.text));
        assert.ok(ins, 'ext mới phải được INSERT');
        assert.match(ins.text, /status/);
    });
    it('🔺 KHÔNG hồi sinh KH ngừng hoạt động: ext inactive + cập nhật toạ độ → status VẪN inactive', async () => {
        const extReal = makeRealExt({}, { existingExt: { id: 44, customer: 5, status: 'inactive', coords_client_uuid: 'old' }, extId: 44 });
        const models = {
            'rt.customer.ext': extReal,
            'rt.route.assignment': { search: async () => [{ saleman: 7, route: 10, from_date: null, to_date: null }] },
            'rt.route.line': { first: async () => ({ id: 1, route: 10, customer: 5, active: true }) },
            'rt.visit': { first: async () => ({ id: 9 }) },
            'res.setting': { readInt: async (k, d) => d },
            'wh.customer': { search: async () => [{ id: 5 }] },
            'sys.log': { write: async () => ({}) },
        };
        const m = new RtMobile({ pool: {}, app: { logger, getContext: () => ({}) }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); return models[n]; } });
        m.context = { user: { id: 7, username: 'cvkd1' } };
        await m.update_customer_coords({ client_uuid: 'u2', customer: 5, lat: 21, lng: 105, accuracy_m: 10 });
        const up = extReal._spy.sql.find((q) => /^UPDATE rt_customer_ext/.test(q.text));
        assert.ok(up);
        assert.doesNotMatch(up.text, /status=/);
    });
    it('set_coords (admin): KH chưa có ext → tạo được', async () => {
        const m = makeRealExt({ 'sys.log': { write: async () => ({}) } }, { existingExt: null });
        const r = await m.set_coords({ customer: 5, lat: 21, lng: 105 });
        assert.equal(r.lat, 21);
        const ins = m._spy.sql.find((q) => /^INSERT INTO rt_customer_ext/.test(q.text));
        assert.match(ins.text, /status/);
    });
});

describe('PHẦN B · create_customer THÔI nuốt lỗi ghi ext', () => {
    it('🔺 ghi ext thất bại → NÉM LỖI ra ngoài (trước đây mất sạch Chủ cửa hàng/Zalo/FB không cảnh báo)', async () => {
        const BtnetSaleman = require('../../btnet/models/bt.saleman');
        const models = {
            'res.setting': { readStr: async (k) => (k === 'bt.saleman.segments' ? JSON.stringify({ N2: ['BTNETSIBUON'] }) : null), readInt: async (k, d) => d },
            'sale.customer.group': { first: async () => ({ id: 2, code: 'BTNETSIBUON' }), search: async () => [{ id: 2, code: 'BTNETSIBUON' }] },
            'sale.customer.group.member': { search: async () => [], write: async (a) => a, remove: async () => 1 },
            'wh.customer': {
                first: async () => null,
                write: async (a) => Object.assign({ id: 1850, code: 'KH1850' }, a),
                findById: async (id) => ({ id, code: 'KH1850', name: 'A' }),
            },
            'res.address': { find_or_create: async () => ({ id: 99 }) },
            'rt.customer.ext': {
                first: async () => null,
                upsert_by_customer: async () => { throw new Error('Trường "Trạng thái" là bắt buộc'); },
            },
        };
        const m = new BtnetSaleman({ pool: {}, app: { logger }, getModel: (n) => { if (!models[n]) throw new Error('no ' + n); const mm = models[n]; if (!mm.columns) mm.columns = []; if (!mm.tableName) mm.tableName = n.replace(/\./g, '_'); return mm; } });
        m.context = { user: { id: 7, username: 'sale7' } };
        await assert.rejects(
            () => m.create_customer({ name: 'A', contact_number: '0912', ward_id: 1, contact_name: 'Chị Hiền', segment: 'N2', zalo_phone: '0912345678' }),
            /bắt buộc/
        ); // KHÔNG nuốt nữa
    });
});
