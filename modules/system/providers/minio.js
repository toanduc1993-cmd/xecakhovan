const { BaseProvider } = require('template-core/services/providers');
const crypto = require('crypto');
const Minio = require('minio');

/**
 * MinIO Storage provider (ADR-0003) — lưu ảnh sản phẩm.
 * Cấu hình ở System → Settings → Providers (provider_class = 'minio'), lưu MÃ HOÁ trong DB.
 * config: { endPoint, port, useSSL, accessKey, secretKey, bucket, publicUrl }.
 */
class MinioStorage extends BaseProvider {
    constructor(opts = {}) {
        super(opts);
        this.opts = Object.assign({
            endPoint: '', port: 443, useSSL: true,
            accessKey: '', secretKey: '', bucket: 'btnet-products', publicUrl: '',
        }, opts);
        this._client = null;
    }

    static get_config() {
        return {
            id: 'minio',
            name: 'MinIO Storage (ảnh sản phẩm)',
            config_template: {
                endPoint: 'minio.lab.liberico.com.vn',
                port: 443,
                useSSL: true,
                accessKey: '',
                secretKey: '',
                bucket: 'btnet-products',
                publicUrl: 'https://minio.lab.liberico.com.vn',
            },
        };
    }

    isConfigured() {
        const o = this.opts;
        return Boolean(o.endPoint && o.accessKey && o.secretKey && o.bucket);
    }

    _cli() {
        if (!this.isConfigured()) {
            throw new Error('MinIO chưa cấu hình — vào System → Settings → Providers → minio');
        }
        if (!this._client) {
            this._client = new Minio.Client({
                endPoint: this.opts.endPoint,
                port: Number(this.opts.port) || (this.opts.useSSL === false ? 80 : 443),
                useSSL: this.opts.useSSL !== false,
                accessKey: this.opts.accessKey,
                secretKey: this.opts.secretKey,
            });
        }
        return this._client;
    }

    /** Key: {prefix}/{id}/{uuid}.{ext} — prefix mặc định 'products' (giữ nguyên đường dẫn ảnh SP cũ). */
    keyFor(productId, ext, prefix) {
        const clean = String(ext || 'jpg').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'jpg';
        const folder = String(prefix || 'products').replace(/[^a-z0-9_-]/gi, '') || 'products';
        return `${folder}/${productId}/${crypto.randomUUID()}.${clean}`;
    }

    /** URL public (path-style / CDN): {publicUrl}/{bucket}/{key}. */
    publicUrl(key) {
        const scheme = this.opts.useSSL === false ? 'http' : 'https';
        const base = (this.opts.publicUrl || `${scheme}://${this.opts.endPoint}`).replace(/\/+$/, '');
        return `${base}/${this.opts.bucket}/${key}`;
    }

    async ensureBucket() {
        const cli = this._cli();
        const exists = await cli.bucketExists(this.opts.bucket).catch(() => false);
        if (!exists) await cli.makeBucket(this.opts.bucket);
    }

    /** Upload buffer → { key, url }. `prefix` để lưu ngoài thư mục products (vd 'banners', 'posts'). */
    async putObject(productId, buffer, { ext = 'jpg', contentType = 'image/jpeg', prefix } = {}) {
        return this.putObjectAt(this.keyFor(productId, ext, prefix), buffer, { contentType });
    }

    /**
     * Upload buffer với key TUỲ Ý (prefix do nơi gọi quyết — vd `visits/...` cho ảnh
     * viếng thăm 64A) → { key, url }. Cùng bucket/cấu hình với ảnh sản phẩm.
     */
    async putObjectAt(key, buffer, { contentType = 'image/jpeg' } = {}) {
        await this.ensureBucket();
        await this._cli().putObject(this.opts.bucket, key, buffer, buffer.length, { 'Content-Type': contentType });
        return { key, url: this.publicUrl(key) };
    }

    /** Xoá object theo key (bỏ qua nếu rỗng). */
    async removeObject(key) {
        if (!key) return;
        await this._cli().removeObject(this.opts.bucket, key);
    }

    /** Kiểm tra kết nối (dùng cho nút Test provider nếu có). */
    async test() {
        await this._cli().bucketExists(this.opts.bucket);
        return { ok: true };
    }
}

module.exports = MinioStorage;
