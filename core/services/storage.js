const fs = require('fs-extra'),
    os = require('os'),
    path = require('path'),
    crypto = require('crypto');

/**
 * Lưu trữ file người dùng (XECA — ADR XK-0007, SPEC-xeca-khovan-v1 §10).
 * Mặc định ghi ra đĩa local như Lilog gốc. Có bản ghi Service Provider id `file-storage`
 * (class `object-storage`) cấu hình đủ thì chuyển sang GCS / S3 / MinIO để nhiều pod dùng chung file.
 * Đã cấu hình object storage mà lỗi thì báo lỗi — KHÔNG quay về đĩa local (file sẽ chỉ nằm trên 1 pod).
 */
const PROVIDER_ID = 'file-storage';
const RESOLVE_TTL_MS = 60 * 1000;
// Nhóm key phục vụ công khai qua URL /<key> (express.static khi lưu local)
const PUBLIC_PREFIXES = ['attachments/', 'content/'];

const CONTENT_TYPES = {
    '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
    '.pdf': 'application/pdf', '.txt': 'text/plain', '.csv': 'text/csv',
    '.doc': 'application/msword', '.xls': 'application/vnd.ms-excel',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
};

function contentTypeOf(key) {
    return CONTENT_TYPES[path.extname(key).toLowerCase()] || 'application/octet-stream';
}

/** Chuẩn hoá key logic; ném lỗi nếu có thể thoát khỏi thư mục gốc. */
function normalizeKey(key) {
    const k = String(key || '').replace(/^\/+/, '');
    if (!k || k.includes('\\') || k.includes('\0') || k.split('/').some(p => p === '..' || p === '.' || p === '')) {
        const e = new Error(`Key lưu trữ không hợp lệ: ${key}`);
        e.status = 400;
        throw e;
    }
    return k;
}

/** Tên file an toàn cho key: chữ thường, [a-z0-9_-], tối đa 60 ký tự. */
function safeName(originalname) {
    const ext = path.extname(originalname || '').toLowerCase().replace(/[^a-z0-9.]/g, '');
    const base = path.basename(originalname || '', path.extname(originalname || ''))
        .normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D')
        .toLowerCase().replace(/[^a-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60);
    return (base || 'file') + ext;
}

/** Key mới cho file đính kèm: attachments/<2>/<2>/<uuid>-<tên>. UUID tránh ghi đè file trùng tên. */
function attachmentKey(originalname) {
    const id = crypto.randomUUID().replace(/-/g, '');
    return `attachments/${id.slice(0, 2)}/${id.slice(2, 4)}/${id}-${safeName(originalname)}`;
}

class Storage {
    /**
     * @param {object} app SagaApp (dùng app.app_dir, app.db, app.logger)
     * @param {object} [opts] {resolver: async () => provider|null} — tiêm cho test
     */
    constructor(app, opts = {}) {
        this.app = app;
        this.publicDir = path.join(app.app_dir, 'public');
        this.privateDir = path.join(app.app_dir, 'assets');
        this.cacheDir = opts.cacheDir || path.join(os.tmpdir(), 'xk-storage-cache');
        this._resolver = opts.resolver || null;
        this._resolved = {at: 0, backend: null, error: null};
    }

    /** Đường dẫn trên đĩa local của một key. */
    localPath(key) {
        const k = normalizeKey(key);
        const root = PUBLIC_PREFIXES.some(p => k.startsWith(p)) ? this.publicDir : this.privateDir;
        return path.join(root, k);
    }

    /** URL công khai (chỉ cho nhóm attachments/, content/). */
    url(key) {
        return '/' + normalizeKey(key);
    }

    async _resolve() {
        if (this._resolver) return this._resolver();
        const db = this.app.db;
        if (!db || (db.hasModel && !db.hasModel('sys.service.provider'))) return null;
        // Tra trước để không ghi log lỗi "Not found" của get_provider mỗi phút khi chưa cấu hình
        const rs = await db.pool.query('SELECT 1 FROM sys_service_provider WHERE id = $1', [PROVIDER_ID]);
        if (rs.rowCount === 0) return null;
        const provider = await db.getModel('sys.service.provider').get_provider(PROVIDER_ID, true);
        if (!provider || typeof provider.isConfigured !== 'function' || !provider.isConfigured()) {
            throw new Error(`Service Provider "${PROVIDER_ID}" có nhưng chưa cấu hình đủ`);
        }
        return provider;
    }

    /** Provider object storage đang dùng, hoặc null nếu lưu local. Nhớ kết quả 60 giây. */
    async remote() {
        const now = Date.now();
        if (now - this._resolved.at >= RESOLVE_TTL_MS) {
            try {
                this._resolved = {at: now, backend: await this._resolve(), error: null};
            } catch (e) {
                // Nhớ cả lỗi để không truy vấn DB ở mỗi request khi cấu hình hỏng
                this._resolved = {at: now, backend: null, error: e};
                if (this.app.logger) this.app.logger.error({err: e.message}, 'file storage: không dùng được provider');
            }
        }
        if (this._resolved.error) throw this._resolved.error;
        return this._resolved.backend;
    }

    reset() {
        this._resolved = {at: 0, backend: null, error: null};
    }

    async isRemote() {
        return Boolean(await this.remote());
    }

    /**
     * Ghi file. `data`: Buffer, hoặc {file: <đường dẫn local>} để ghi từ file tạm.
     * @returns {{key: string, url: string|null}}
     */
    async put(key, data, opts = {}) {
        const k = normalizeKey(key);
        const contentType = opts.contentType || contentTypeOf(k);
        const remote = await this.remote();
        if (remote) {
            if (Buffer.isBuffer(data)) {
                await remote.put(k, data, data.length, contentType);
            } else {
                const st = await fs.stat(data.file);
                await remote.put(k, fs.createReadStream(data.file), st.size, contentType);
            }
        } else {
            const dest = this.localPath(k);
            await fs.ensureDir(path.dirname(dest));
            if (Buffer.isBuffer(data)) await fs.writeFile(dest, data);
            else await fs.copy(data.file, dest, {overwrite: true});
        }
        return {key: k, url: PUBLIC_PREFIXES.some(p => k.startsWith(p)) ? this.url(k) : null};
    }

    /** {size, etag} hoặc null. */
    async stat(key) {
        const k = normalizeKey(key);
        const remote = await this.remote();
        if (remote) return remote.stat(k);
        try {
            const st = await fs.stat(this.localPath(k));
            return {size: st.size, etag: `${st.size}-${st.mtimeMs}`};
        } catch (e) {
            if (e.code === 'ENOENT') return null;
            throw e;
        }
    }

    async exists(key) {
        return Boolean(await this.stat(key));
    }

    async createReadStream(key) {
        const k = normalizeKey(key);
        const remote = await this.remote();
        if (remote) return remote.getStream(k);
        return fs.createReadStream(this.localPath(k));
    }

    async remove(key) {
        const k = normalizeKey(key);
        const remote = await this.remote();
        if (remote) return remote.remove(k);
        await fs.remove(this.localPath(k));
    }

    /**
     * Đường dẫn file local để đọc (Aspose chỉ mở được file trên đĩa).
     * Lưu local: trả thẳng đường dẫn. Object storage: tải về thư mục cache, nhớ theo etag.
     */
    async toLocalFile(key) {
        const k = normalizeKey(key);
        const remote = await this.remote();
        if (!remote) return this.localPath(k);
        const st = await remote.stat(k);
        if (!st) {
            const e = new Error(`Không tìm thấy file: ${k}`);
            e.status = 404;
            throw e;
        }
        const tag = crypto.createHash('sha1').update(`${k}|${st.etag}`).digest('hex');
        const dest = path.join(this.cacheDir, tag + path.extname(k));
        if (!(await fs.pathExists(dest))) {
            await fs.ensureDir(this.cacheDir);
            const tmp = `${dest}.${process.pid}.${Date.now()}.part`;
            await remote.download(k, tmp);
            await fs.move(tmp, dest, {overwrite: true});
        }
        return dest;
    }

    /**
     * Middleware cho GET /attachments/*, /content/* — đặt TRƯỚC express.static.
     * Lưu local, hoặc file còn trên đĩa (dữ liệu cũ chưa đồng bộ): nhường express.static.
     * Object storage: 302 sang URL ký tạm. Không cần đăng nhập (giữ hành vi cũ).
     */
    middleware() {
        return async (req, res, next) => {
            try {
                const remote = await this.remote();
                if (!remote) return next();
                let key;
                try {
                    key = normalizeKey(decodeURIComponent(req.path));
                } catch (e) {
                    return next();
                }
                if (await fs.pathExists(this.localPath(key))) return next();
                const signed = await remote.signedUrl(key);
                const ttl = Number(remote.opts && remote.opts.signedUrlTtl) || 900;
                res.set('Cache-Control', `private, max-age=${Math.max(0, Math.floor(ttl * 2 / 3))}`);
                return res.redirect(302, signed);
            } catch (e) {
                return next(e);
            }
        };
    }
}

/**
 * Key lưu trữ của mẫu in từ giá trị `res_printable.template`.
 * Mẫu người dùng tải lên lưu `assets/print-templates/<id>.<ext>` → key `print-templates/<id>.<ext>`.
 * Mẫu đi kèm code (vd modules/xeca-khovan/print-templates/...) → null (đọc thẳng từ đĩa).
 */
function printTemplateKey(template) {
    const t = String(template || '').replace(/\\/g, '/').replace(/^\.\//, '');
    return t.startsWith('assets/print-templates/') ? t.slice('assets/'.length) : null;
}

module.exports = {
    Storage,
    PROVIDER_ID,
    normalizeKey,
    safeName,
    attachmentKey,
    contentTypeOf,
    printTemplateKey,
};
