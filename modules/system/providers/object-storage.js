const { BaseProvider } = require('template-core/services/providers');
const crypto = require('crypto');
const Minio = require('minio');

/**
 * object-storage — nơi lưu file người dùng (ảnh, file đính kèm, mẫu in) khi chạy nhiều pod
 * (ADR XK-0007, SPEC-xeca-khovan-v1 §10). Một provider cho GCS, AWS S3 và MinIO qua API S3
 * của thư viện `minio` có sẵn — không thêm dependency.
 *  - gcs  : cổng XML API tương thích S3 (storage.googleapis.com), accessKey/secretKey = khoá HMAC.
 *  - s3   : AWS S3, bắt buộc region.
 *  - minio: máy chủ MinIO tự dựng.
 * Cấu hình ở System → Service Providers, bản ghi id `file-storage`, lưu MÃ HOÁ trong DB.
 * Provider không tự tạo bucket: bucket phải có sẵn (quyền tạo bucket là quyền rộng hơn cần thiết).
 */
const DRIVER_DEFAULTS = {
    gcs: {endPoint: 'storage.googleapis.com', region: 'auto'},
    s3: {endPoint: '', region: ''},
    minio: {endPoint: '', region: 'us-east-1'},
};

class ObjectStorage extends BaseProvider {
    constructor(opts = {}) {
        super(opts);
        const driver = DRIVER_DEFAULTS[opts.driver] ? opts.driver : 'gcs';
        const d = DRIVER_DEFAULTS[driver];
        this.opts = Object.assign({
            driver, endPoint: '', port: 443, useSSL: true, region: '',
            accessKey: '', secretKey: '', bucket: '', prefix: '', signedUrlTtl: 900,
        }, opts);
        this.opts.driver = driver;
        if (!this.opts.endPoint) {
            this.opts.endPoint = driver === 's3' && this.opts.region ? `s3.${this.opts.region}.amazonaws.com` : d.endPoint;
        }
        if (!this.opts.region) this.opts.region = d.region;
        this._client = opts._client || null; // tiêm cho test
    }

    static get_config() {
        return {
            id: 'object-storage',
            name: 'Lưu trữ file (GCS / S3 / MinIO)',
            config_template: {
                driver: 'gcs',
                endPoint: '',
                port: 443,
                useSSL: true,
                region: '',
                accessKey: '',
                secretKey: '',
                bucket: '',
                prefix: '',
                signedUrlTtl: 900,
            },
        };
    }

    isConfigured() {
        const o = this.opts;
        return Boolean(o.endPoint && o.region && o.accessKey && o.secretKey && o.bucket);
    }

    _cli() {
        if (!this.isConfigured()) {
            throw new Error('Lưu trữ file chưa cấu hình đủ (endPoint, region, accessKey, secretKey, bucket)');
        }
        if (!this._client) {
            const useSSL = this.opts.useSSL !== false && this.opts.useSSL !== 'false';
            this._client = new Minio.Client({
                endPoint: this.opts.endPoint,
                port: Number(this.opts.port) || (useSSL ? 443 : 80),
                useSSL,
                region: this.opts.region,
                accessKey: this.opts.accessKey,
                secretKey: this.opts.secretKey,
                pathStyle: true,
            });
        }
        return this._client;
    }

    /** Key trong bucket = prefix cấu hình + key logic (vd `prod/attachments/ab/cd/x.jpg`). */
    objectName(key) {
        const prefix = String(this.opts.prefix || '').replace(/^\/+/, '');
        return prefix && !prefix.endsWith('/') ? `${prefix}/${key}` : prefix + key;
    }

    /** @param {Buffer|import('stream').Readable} data */
    async put(key, data, size, contentType) {
        await this._cli().putObject(this.opts.bucket, this.objectName(key), data, size,
            {'Content-Type': contentType || 'application/octet-stream'});
    }

    async getStream(key) {
        return this._cli().getObject(this.opts.bucket, this.objectName(key));
    }

    async download(key, filePath) {
        await this._cli().fGetObject(this.opts.bucket, this.objectName(key), filePath);
    }

    /** {size, etag} hoặc null nếu không có object. */
    async stat(key) {
        try {
            const st = await this._cli().statObject(this.opts.bucket, this.objectName(key));
            return {size: st.size, etag: st.etag};
        } catch (e) {
            if (e && (e.code === 'NotFound' || e.code === 'NoSuchKey')) return null;
            throw e;
        }
    }

    async remove(key) {
        await this._cli().removeObject(this.opts.bucket, this.objectName(key));
    }

    async signedUrl(key) {
        const ttl = Number(this.opts.signedUrlTtl) || 900;
        return this._cli().presignedGetObject(this.opts.bucket, this.objectName(key), ttl);
    }

    /** Nút Test: ghi → đọc → ký URL → xoá, báo bước hỏng. */
    async test() {
        const key = `_healthcheck/${crypto.randomUUID()}.txt`;
        const body = Buffer.from(`xeca-khovan ${new Date().toISOString()}`);
        const steps = [
            ['ghi', () => this.put(key, body, body.length, 'text/plain')],
            ['đọc', async () => {
                const st = await this.stat(key);
                if (!st || st.size !== body.length) throw new Error('object vừa ghi không đọc lại được');
            }],
            ['ký URL', () => this.signedUrl(key)],
            ['xoá', () => this.remove(key)],
        ];
        for (const [name, fn] of steps) {
            try {
                await fn();
            } catch (e) {
                throw new Error(`Lưu trữ file lỗi ở bước ${name}: ${e.message}`);
            }
        }
        return {ok: true, bucket: this.opts.bucket, driver: this.opts.driver};
    }
}

module.exports = ObjectStorage;
