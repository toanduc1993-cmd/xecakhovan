const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');
const fs = require('fs-extra');
const { Readable } = require('stream');

const {
    Storage, normalizeKey, safeName, attachmentKey, printTemplateKey,
} = require('template-core/services/storage');
const ObjectStorage = require('../providers/object-storage');

let dir;
before(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'xk-storage-'));
});
after(async () => {
    await fs.remove(dir);
});

/** Object storage giả lập trong bộ nhớ, cùng interface với providers/object-storage. */
function fakeRemote() {
    const objects = new Map();
    const calls = { download: 0, put: 0 };
    return {
        objects, calls,
        opts: { signedUrlTtl: 900 },
        async put(key, data, size, contentType) {
            calls.put++;
            let buf = data;
            if (!Buffer.isBuffer(data)) {
                const chunks = [];
                for await (const c of data) chunks.push(c);
                buf = Buffer.concat(chunks);
            }
            objects.set(key, { buf, contentType, etag: `e${calls.put}` });
        },
        async stat(key) {
            const o = objects.get(key);
            return o ? { size: o.buf.length, etag: o.etag } : null;
        },
        async getStream(key) { return Readable.from(objects.get(key).buf); },
        async download(key, file) {
            calls.download++;
            await fs.writeFile(file, objects.get(key).buf);
        },
        async remove(key) { objects.delete(key); },
        async signedUrl(key) { return `https://bucket.test/${key}?sig=1`; },
    };
}

function makeStorage(sub, resolver) {
    const app = { app_dir: path.join(dir, sub) };
    return new Storage(app, { resolver, cacheDir: path.join(dir, sub, 'cache') });
}

function makeRes() {
    return {
        headers: {}, redirected: null,
        set(k, v) { this.headers[k] = v; return this; },
        redirect(code, url) { this.redirected = { code, url }; },
    };
}

describe('Storage key — chuẩn hoá và chống thoát thư mục', () => {
    it('should bỏ / đầu và giữ key hợp lệ', () => {
        assert.equal(normalizeKey('/attachments/ab/cd/x.jpg'), 'attachments/ab/cd/x.jpg');
    });

    it('should reject key có .., \\, phần rỗng hoặc rỗng', () => {
        for (const k of ['attachments/../../etc/passwd', '../x', 'a\\b', 'a//b', '', 'a/./b']) {
            assert.throws(() => normalizeKey(k), /không hợp lệ/, k);
        }
    });

    it('should tạo tên file an toàn từ tên tiếng Việt có dấu', () => {
        assert.equal(safeName('Ảnh Hàng Đã Lên Xe.JPG'), 'anh_hang_da_len_xe.jpg');
        assert.equal(safeName('###.png'), 'file.png');
    });

    it('should sinh key đính kèm khác nhau cho 2 file trùng tên', () => {
        const a = attachmentKey('photo.jpg');
        const b = attachmentKey('photo.jpg');
        assert.match(a, /^attachments\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{32}-photo\.jpg$/);
        assert.notEqual(a, b);
    });

    it('should map mẫu in tải lên sang key, mẫu đi kèm code thì null', () => {
        assert.equal(printTemplateKey('assets/print-templates/12.xlsx'), 'print-templates/12.xlsx');
        assert.equal(printTemplateKey('./assets/print-templates/12.xlsx'), 'print-templates/12.xlsx');
        assert.equal(printTemplateKey('modules/xeca-khovan/print-templates/to-khai-gui-hang.xlsx'), null);
    });
});

describe('Storage — đĩa local (mặc định, chưa có provider file-storage)', () => {
    it('should ghi attachments vào public/ và mẫu in vào assets/', async () => {
        const st = makeStorage('local1', async () => null);
        const r = await st.put('attachments/ab/cd/x.jpg', Buffer.from('img'));
        assert.equal(r.url, '/attachments/ab/cd/x.jpg');
        assert.equal(await fs.readFile(path.join(dir, 'local1/public/attachments/ab/cd/x.jpg'), 'utf8'), 'img');

        const src = path.join(dir, 'tpl.xlsx');
        await fs.writeFile(src, 'xlsx');
        const t = await st.put('print-templates/7.xlsx', { file: src });
        assert.equal(t.url, null);
        assert.equal(await st.toLocalFile('print-templates/7.xlsx'), path.join(dir, 'local1/assets/print-templates/7.xlsx'));
    });

    it('should stat, đọc stream và xoá', async () => {
        const st = makeStorage('local2', async () => null);
        await st.put('tmp/imports/a.xlsx', Buffer.from('12345'));
        assert.equal((await st.stat('tmp/imports/a.xlsx')).size, 5);
        const chunks = [];
        for await (const c of await st.createReadStream('tmp/imports/a.xlsx')) chunks.push(c);
        assert.equal(Buffer.concat(chunks).toString(), '12345');
        await st.remove('tmp/imports/a.xlsx');
        assert.equal(await st.exists('tmp/imports/a.xlsx'), false);
    });

    it('should nhường express.static khi lưu local', async () => {
        const st = makeStorage('local3', async () => null);
        let nexted = false;
        const res = makeRes();
        await st.middleware()({ path: '/attachments/ab/cd/x.jpg' }, res, () => { nexted = true; });
        assert.equal(nexted, true);
        assert.equal(res.redirected, null);
    });
});

describe('Storage — object storage (provider file-storage)', () => {
    it('should ghi lên object storage, KHÔNG ghi ra đĩa local', async () => {
        const remote = fakeRemote();
        const st = makeStorage('remote1', async () => remote);
        await st.put('attachments/ab/cd/x.jpg', Buffer.from('img'), { contentType: 'image/jpeg' });
        assert.equal(remote.objects.get('attachments/ab/cd/x.jpg').buf.toString(), 'img');
        assert.equal(remote.objects.get('attachments/ab/cd/x.jpg').contentType, 'image/jpeg');
        assert.equal(await fs.pathExists(path.join(dir, 'remote1/public/attachments/ab/cd/x.jpg')), false);
    });

    it('should ghi từ file tạm qua stream', async () => {
        const remote = fakeRemote();
        const st = makeStorage('remote2', async () => remote);
        const src = path.join(dir, 'up.bin');
        await fs.writeFile(src, 'abc');
        await st.put('print-templates/9.xlsx', { file: src });
        assert.equal(remote.objects.get('print-templates/9.xlsx').buf.toString(), 'abc');
    });

    it('should tải mẫu in về cache 1 lần theo etag, tải lại khi object đổi', async () => {
        const remote = fakeRemote();
        const st = makeStorage('remote3', async () => remote);
        await st.put('print-templates/1.xlsx', Buffer.from('v1'));
        const p1 = await st.toLocalFile('print-templates/1.xlsx');
        const p2 = await st.toLocalFile('print-templates/1.xlsx');
        assert.equal(p1, p2);
        assert.equal(remote.calls.download, 1);
        assert.equal(await fs.readFile(p1, 'utf8'), 'v1');

        await st.put('print-templates/1.xlsx', Buffer.from('v2'));
        const p3 = await st.toLocalFile('print-templates/1.xlsx');
        assert.notEqual(p3, p1);
        assert.equal(await fs.readFile(p3, 'utf8'), 'v2');
    });

    it('should báo 404 khi mẫu in không có trên object storage', async () => {
        const st = makeStorage('remote4', async () => fakeRemote());
        await assert.rejects(st.toLocalFile('print-templates/404.xlsx'), e => e.status === 404);
    });

    it('should 302 sang URL ký tạm khi file không còn trên đĩa local', async () => {
        const st = makeStorage('remote5', async () => fakeRemote());
        const res = makeRes();
        await st.middleware()({ path: '/attachments/ab/cd/x%20y.jpg' }, res, () => assert.fail('không được next'));
        assert.equal(res.redirected.code, 302);
        assert.equal(res.redirected.url, 'https://bucket.test/attachments/ab/cd/x y.jpg?sig=1');
        assert.match(res.headers['Cache-Control'], /^private, max-age=600$/);
    });

    it('should vẫn phục vụ file cũ còn trên đĩa local (chưa đồng bộ)', async () => {
        const st = makeStorage('remote6', async () => fakeRemote());
        await fs.outputFile(path.join(dir, 'remote6/public/attachments/old/aa/x.jpg'), 'old');
        let nexted = false;
        await st.middleware()({ path: '/attachments/old/aa/x.jpg' }, makeRes(), () => { nexted = true; });
        assert.equal(nexted, true);
    });

    it('should bỏ qua (next) đường dẫn cố thoát thư mục', async () => {
        const st = makeStorage('remote7', async () => fakeRemote());
        const res = makeRes();
        let nexted = false;
        await st.middleware()({ path: '/attachments/..%2F..%2Fconfig%2Fdev.js' }, res, () => { nexted = true; });
        assert.equal(nexted, true);
        assert.equal(res.redirected, null);
    });

    it('should báo lỗi (không quay về đĩa local) khi provider hỏng, và nhớ lỗi 60 giây', async () => {
        let resolves = 0;
        const st = makeStorage('remote8', async () => { resolves++; throw new Error('provider hỏng'); });
        await assert.rejects(st.put('attachments/a/b/c.jpg', Buffer.from('x')), /provider hỏng/);
        await assert.rejects(st.isRemote(), /provider hỏng/);
        assert.equal(resolves, 1);
        assert.equal(await fs.pathExists(path.join(dir, 'remote8/public/attachments/a/b/c.jpg')), false);
    });
});

describe('ObjectStorage provider — cấu hình GCS / S3 / MinIO', () => {
    const keys = { accessKey: 'AK', secretKey: 'SK', bucket: 'b' };

    it('should điền mặc định cho gcs', () => {
        const p = new ObjectStorage({ driver: 'gcs', ...keys });
        assert.equal(p.opts.endPoint, 'storage.googleapis.com');
        assert.equal(p.opts.region, 'auto');
        assert.equal(p.isConfigured(), true);
    });

    it('should dựng endpoint s3 từ region và bắt buộc region', () => {
        assert.equal(new ObjectStorage({ driver: 's3', region: 'ap-southeast-1', ...keys }).opts.endPoint, 's3.ap-southeast-1.amazonaws.com');
        assert.equal(new ObjectStorage({ driver: 's3', ...keys }).isConfigured(), false);
    });

    it('should bắt buộc endPoint với minio', () => {
        assert.equal(new ObjectStorage({ driver: 'minio', ...keys }).isConfigured(), false);
        const p = new ObjectStorage({ driver: 'minio', endPoint: 'minio.lab', ...keys });
        assert.equal(p.opts.region, 'us-east-1');
        assert.equal(p.isConfigured(), true);
    });

    it('should reject cấu hình thiếu khoá', () => {
        assert.equal(new ObjectStorage({ driver: 'gcs', bucket: 'b' }).isConfigured(), false);
    });

    it('should ghép prefix vào tên object', () => {
        assert.equal(new ObjectStorage({ prefix: 'prod' }).objectName('attachments/x.jpg'), 'prod/attachments/x.jpg');
        assert.equal(new ObjectStorage({ prefix: 'prod/' }).objectName('attachments/x.jpg'), 'prod/attachments/x.jpg');
        assert.equal(new ObjectStorage({}).objectName('attachments/x.jpg'), 'attachments/x.jpg');
    });

    it('should trả null khi object không tồn tại', async () => {
        const client = { statObject: async () => { const e = new Error('nf'); e.code = 'NotFound'; throw e; } };
        const p = new ObjectStorage({ driver: 'gcs', ...keys, _client: client });
        assert.equal(await p.stat('x'), null);
    });

    it('should chạy đủ 4 bước khi Test và báo đúng bước hỏng', async () => {
        const store = new Map();
        const client = {
            putObject: async (b, k, data) => { store.set(k, data); },
            statObject: async (b, k) => ({ size: store.get(k).length, etag: 'e' }),
            presignedGetObject: async () => 'https://signed',
            removeObject: async (b, k) => { store.delete(k); },
        };
        const p = new ObjectStorage({ driver: 'gcs', ...keys, prefix: 'prod', _client: client });
        assert.deepEqual(await p.test(), { ok: true, bucket: 'b', driver: 'gcs' });
        assert.equal(store.size, 0, 'object thử phải được xoá');

        client.presignedGetObject = async () => { throw new Error('SignatureDoesNotMatch'); };
        await assert.rejects(p.test(), /bước ký URL: SignatureDoesNotMatch/);
    });
});
