const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Jimp = require('jimp');

const { isAllowedMime, normalizeContext, buildFileId, MAX_EDGE } = require('../lib/upload');
const RtMobile = require('../models/rt.mobile');

describe('E-BE-4.7 · lib/upload (thuần)', () => {
    it('isAllowedMime: chấp nhận jpg/png, loại khác', () => {
        assert.ok(isAllowedMime('image/jpeg'));
        assert.ok(isAllowedMime('image/PNG'));
        assert.equal(isAllowedMime('image/gif'), false);
        assert.equal(isAllowedMime(''), false);
    });
    it('normalizeContext: hợp lệ giữ nguyên, lạ → note', () => {
        assert.equal(normalizeContext('selfie'), 'selfie');
        assert.equal(normalizeContext('xxx'), 'note');
    });
    it('buildFileId: rt/YYYY/MM/<id>.<ext>', () => {
        assert.equal(buildFileId(2026, 6, 'abc', 'jpg'), 'rt/2026/06/abc.jpg');
        assert.equal(buildFileId(2026, 12, 'x', '.png'), 'rt/2026/12/x.png');
    });
});

describe('E-BE-4.7 · rt.mobile.upload (jimp + lưu file)', () => {
    function makeMobile(tmpDir) {
        const logger = { info() {}, debug() {}, warn() {}, error() {} };
        const db = {
            pool: {},
            app: { logger, app_dir: tmpDir, config: { public_dir: tmpDir }, getContext: () => ({}) },
            getModel: () => { throw new Error('no'); },
        };
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        return m;
    }

    it('nén ảnh lớn xuống ≤1600px, lưu file, trả file_id/width/bytes', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rtupload-'));
        const big = new Jimp(2000, 1000, 0xff0000ff);
        const buf = await big.getBufferAsync(Jimp.MIME_PNG);
        const m = makeMobile(tmp);
        const r = await m.upload({ buffer: buf, mimetype: 'image/png' }, { context: 'display', ref: 'v1' });
        assert.ok(r.file_id.startsWith('rt/'));
        assert.ok(r.width <= MAX_EDGE && r.height <= MAX_EDGE, 'phải resize ≤1600');
        assert.equal(r.width, 1600); // 2000x1000 scaleToFit 1600 → 1600x800
        assert.ok(r.bytes > 0);
        assert.equal(r.context, 'display');
        assert.ok(fs.existsSync(path.join(tmp, r.file_id)), 'file đã được ghi');
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    it('từ chối định dạng không hợp lệ', async () => {
        const m = makeMobile(os.tmpdir());
        await assert.rejects(() => m.upload({ buffer: Buffer.from('x'), mimetype: 'image/gif' }), /không hợp lệ/);
    });

    it('thiếu file → lỗi', async () => {
        const m = makeMobile(os.tmpdir());
        await assert.rejects(() => m.upload(null), /Thiếu file/);
    });
});

describe('64A.1 · rt.mobile.upload chọn backend MinIO / local', () => {
    function makeMobileWithProvider(tmpDir, provider) {
        const logger = { info() {}, debug() {}, warn() {}, error() {} };
        const db = {
            pool: {},
            app: { logger, app_dir: tmpDir, config: { public_dir: tmpDir }, getContext: () => ({}) },
            getModel: (name) => {
                if (name === 'sys.service.provider') {
                    return { get_provider: async () => provider };
                }
                throw new Error('no');
            },
        };
        const m = new RtMobile(db);
        m.context = { user: { id: 7 } };
        return m;
    }

    async function smallJpeg() {
        const img = new Jimp(10, 10, 0x00ff00ff);
        return img.getBufferAsync(Jimp.MIME_JPEG);
    }

    it('MinIO cấu hình → key prefix visits/, file_id là URL đầy đủ, KHÔNG ghi ổ đĩa', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rtupload-'));
        const puts = [];
        const provider = {
            isConfigured: () => true,
            putObjectAt: async (key, buf, opts) => {
                puts.push({ key, bytes: buf.length, opts });
                return { key, url: `https://minio.test/btnet-products/${key}` };
            },
        };
        const m = makeMobileWithProvider(tmp, provider);
        const r = await m.upload({ buffer: await smallJpeg(), mimetype: 'image/jpeg' }, { context: 'selfie' });
        assert.equal(puts.length, 1);
        assert.match(puts[0].key, /^visits\/\d{4}\/\d{2}\/[0-9a-f-]+\.jpg$/);
        assert.ok(r.file_id.startsWith('https://minio.test/'), 'file_id phải là URL đầy đủ');
        assert.ok(r.bytes > 0);
        // Không có file nào rơi xuống thư mục local
        assert.ok(!fs.existsSync(path.join(tmp, 'rt')), 'không được ghi ổ đĩa khi MinIO ok');
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    it('MinIO cấu hình nhưng lỗi lúc put → fallback ghi ổ đĩa như cũ', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rtupload-'));
        const provider = {
            isConfigured: () => true,
            putObjectAt: async () => { throw new Error('network down'); },
        };
        const m = makeMobileWithProvider(tmp, provider);
        const r = await m.upload({ buffer: await smallJpeg(), mimetype: 'image/jpeg' }, {});
        assert.ok(r.file_id.startsWith('rt/'), 'fallback về file_id tương đối');
        assert.ok(fs.existsSync(path.join(tmp, r.file_id)), 'file đã ghi ổ đĩa');
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    it('provider chưa cấu hình (isConfigured=false) → đi thẳng ổ đĩa', async () => {
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rtupload-'));
        const provider = { isConfigured: () => false, putObjectAt: async () => { throw new Error('không được gọi'); } };
        const m = makeMobileWithProvider(tmp, provider);
        const r = await m.upload({ buffer: await smallJpeg(), mimetype: 'image/jpeg' }, {});
        assert.ok(r.file_id.startsWith('rt/'));
        fs.rmSync(tmp, { recursive: true, force: true });
    });
});
