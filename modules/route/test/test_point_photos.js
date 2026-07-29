const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PassThrough } = require('stream');

const RtCustomerExt = require('../models/rt.customer.ext');
const ctrl = require('../controller');

/**
 * 64A.2 — Panel điểm bán tab Viếng thăm: ảnh check-in + trưng bày theo lượt ghé
 * (map qua client_uuid, MỘT truy vấn mỗi loại) + export zip ảnh theo điểm bán.
 */

const logger = { info() {}, debug() {}, warn() {}, error() {} };

function makeExt(models) {
    const db = {
        pool: {},
        app: { logger, getContext: () => ({}) },
        getModel: (n) => {
            if (models[n]) return models[n];
            throw new Error('no ' + n);
        },
    };
    return new RtCustomerExt(db);
}

describe('64A.2A · rt.customer.ext._recent_visits ghép ảnh theo lượt ghé', () => {
    it('map rt_visit qua client_uuid: checkin_photo + display_photos + checkout_at', async () => {
        const searches = { visit: 0, step: 0 };
        const m = makeExt({
            'bt.saleman.checkin': {
                search: async () => [
                    { client_uuid: 'u1', checkin_at: 't1', saleman_id_name: 'A', checkin_type: 'trong_tuyen', note: '' },
                    { client_uuid: 'u2', checkin_at: 't2', saleman_id_name: 'B', checkin_type: '', note: '' },
                    { client_uuid: null, checkin_at: 't3', saleman_id_name: 'C', checkin_type: '', note: 'x' },
                ],
            },
            'rt.visit': {
                search: async () => {
                    searches.visit += 1;
                    return [
                        { id: 11, client_uuid: 'u1', checkout_at: 'out1', checkin_photo: 'https://minio.test/b/visits/x.jpg' },
                        { id: 12, client_uuid: 'u2', checkout_at: null, checkin_photo: 'rt/2026/07/a.jpg' },
                    ];
                },
            },
            'rt.visit.step': {
                search: async (domains) => {
                    const step = domains.find((d) => Array.isArray(d) && d[0] === 'step');
                    if (step && step[2] === 'display_photo') {
                        searches.step += 1;
                        return [{ visit: 11, photos: ['rt/1.jpg', { file_id: 'https://m/2.jpg' }] }];
                    }
                    return []; // bước note (ghi chú) — không liên quan test này
                },
            },
        });
        const rows = await m._recent_visits(5, 20);
        assert.equal(rows.length, 3);
        assert.equal(rows[0].checkin_photo, 'https://minio.test/b/visits/x.jpg');
        assert.equal(rows[0].checkout_at, 'out1');
        assert.deepEqual(rows[0].display_photos, ['rt/1.jpg', 'https://m/2.jpg']);
        assert.equal(rows[1].checkin_photo, 'rt/2026/07/a.jpg');
        assert.deepEqual(rows[1].display_photos, []);
        // checkin không có client_uuid → không ảnh, không vỡ
        assert.equal(rows[2].checkin_photo, null);
        // Gom MỘT truy vấn mỗi loại (tránh N+1)
        assert.equal(searches.visit, 1);
        assert.equal(searches.step, 1);
    });
});

describe('64A.2B · controller.export_point_photos (zip ảnh điểm bán)', () => {
    it('zip gồm ảnh local đọc được; ảnh thiếu bỏ qua không vỡ zip; tên file đúng quy ước', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ptphotos-'));
        const fid = 'rt/2026/07/ok.jpg';
        fs.mkdirSync(path.dirname(path.join(tmp, fid)), { recursive: true });
        fs.writeFileSync(path.join(tmp, fid), Buffer.from('jpegdata'));

        const models = {
            'wh.customer': { findById: async () => ({ id: 5, code: 'KH01' }) },
            'rt.visit': {
                search: async () => [
                    { id: 11, checkin_at: '2026-07-01T08:00:00+07:00', checkin_photo: fid },
                    { id: 12, checkin_at: '2026-07-02T08:00:00+07:00', checkin_photo: 'rt/2026/07/missing.jpg' },
                ],
            },
            'rt.customer.ext': { _display_photos: async () => ({ 11: ['rt/2026/07/missing2.jpg'] }) },
        };
        const req = {
            required: () => {},
            query: { customer: '5' },
            user: { id: 1 },
            db: {
                app: { logger, config: { public_dir: tmp }, app_dir: tmp },
                getModel: (n) => { if (models[n]) return models[n]; throw new Error('no ' + n); },
            },
        };
        const headers = {};
        const res = new PassThrough();
        res.setHeader = (k, v) => { headers[k] = v; };
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        const ended = new Promise((r) => res.on('end', r)); // đăng ký TRƯỚC khi gọi ctrl (tránh race)
        let nextErr = null;
        await ctrl.export_point_photos(req, res, (e) => { nextErr = e; });
        await ended;

        assert.equal(nextErr, null);
        assert.equal(headers['Content-Type'], 'application/zip');
        assert.match(headers['Content-Disposition'], /anh-diem-ban-KH01-/);
        const zip = Buffer.concat(chunks);
        assert.equal(zip.slice(0, 2).toString(), 'PK', 'đúng chữ ký file zip');
        // Zip chứa entry tên đúng quy ước; 2 ảnh lỗi bị bỏ qua (không có entry, không vỡ)
        const names = zip.toString('latin1');
        assert.ok(names.includes('2026-07-01_KH01_checkin_1.jpg'));
        assert.ok(!names.includes('missing'));
        fs.rmSync(tmp, { recursive: true, force: true });
    });
});
