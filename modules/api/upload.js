/**
 * POST /api/v1/upload (+ v2) — upload nhiều ảnh hiện trường cho App đi tuyến / POD.
 * Field 'files' (multipart/form-data, cho phép nhiều file). Resize ≤1920px cạnh dài, nén JPEG q80,
 * GIỮ EXIF (segment APP1: GPS/timestamp) cho ảnh JPEG bằng cách inject lại sau khi nén.
 * Trả MẢNG [{ url, safename, originalname, mimetype, size }]. Lưu public/attachments/xx/yy/.
 * Auth: JWT Bearer (passport). Không cần quyền riêng — dùng chung cho App đi tuyến + POD.
 */
const multer = require('multer');
const Jimp = require('jimp');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ALLOWED = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
const MAX_EDGE = 1920;
const MAX_FILES = 10;
const MAX_BYTES = 10 * 1024 * 1024; // 10 MB/file (trước nén)

const _multer = multer({
    storage: multer.memoryStorage(),
    limits: { files: MAX_FILES, fileSize: MAX_BYTES },
}).array('files', MAX_FILES);

/** Parse multipart; đổi lỗi multer (quá 10 file / quá 10MB) thành 400 thay vì 500. */
function middleware(req, res, next) {
    _multer(req, res, (err) => {
        if (err) return res.status(400).json({ message: err.message || 'Upload lỗi' });
        next();
    });
}

/** Lấy segment APP1 (EXIF) từ JPEG gốc để inject lại sau khi nén. null nếu không có / không phải JPEG. */
function extractApp1(buf) {
    if (!buf || buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
    let off = 2;
    while (off + 4 <= buf.length) {
        if (buf[off] !== 0xFF) break;
        const marker = buf[off + 1];
        if (marker === 0xDA) break; // SOS — hết phần header, dừng
        const len = buf.readUInt16BE(off + 2);
        if (marker === 0xE1) return buf.slice(off, off + 2 + len);
        off += 2 + len;
    }
    return null;
}

/** Chèn segment APP1 ngay sau SOI (FFD8) của ảnh JPEG đã nén. */
function injectApp1(jpeg, app1) {
    if (!app1) return jpeg;
    return Buffer.concat([jpeg.slice(0, 2), app1, jpeg.slice(2)]);
}

/** Resize+nén JPEG q80, giữ EXIF cho JPEG. Lỗi (vd webp jimp không đọc được) → giữ nguyên gốc. */
async function processImage(file) {
    try {
        const img = await Jimp.read(file.buffer);
        if (img.bitmap.width > MAX_EDGE || img.bitmap.height > MAX_EDGE) img.scaleToFit(MAX_EDGE, MAX_EDGE);
        img.quality(80);
        let out = await img.getBufferAsync(Jimp.MIME_JPEG);
        const mt = String(file.mimetype).toLowerCase();
        if (mt === 'image/jpeg' || mt === 'image/jpg') out = injectApp1(out, extractApp1(file.buffer));
        return { buffer: out, ext: '.jpg', mimetype: 'image/jpeg' };
    } catch (e) {
        const mt = String(file.mimetype).toLowerCase();
        const ext = mt === 'image/png' ? '.png' : (mt === 'image/webp' ? '.webp' : '.jpg');
        return { buffer: file.buffer, ext, mimetype: file.mimetype };
    }
}

async function handler(req, res) {
    try {
        const files = req.files || [];
        if (!files.length) return res.status(400).json({ message: 'Không có tệp nào được tải lên' });
        const app = req.core;
        const publicDir = (app.config && app.config.public_dir) || path.join(app.app_dir, 'public');
        const out = [];
        for (const f of files) {
            if (!ALLOWED.includes(String(f.mimetype).toLowerCase())) {
                return res.status(400).json({ message: 'Định dạng ảnh không hợp lệ. Chỉ chấp nhận JPEG, PNG, WebP.' });
            }
            const proc = await processImage(f);
            const orig = f.originalname || 'image';
            const origExt = path.extname(orig);
            const base = orig.slice(0, orig.length - origExt.length).replace(/[^a-z0-9]/gi, '_').toLowerCase() || 'image';
            const safename = base + proc.ext;
            const hash = crypto.randomBytes(8).toString('hex');
            const s1 = hash.substr(0, 2), s2 = hash.substr(2, 2);
            const destDir = path.join(publicDir, 'attachments', s1, s2);
            fs.mkdirSync(destDir, { recursive: true });
            fs.writeFileSync(path.join(destDir, safename), proc.buffer);
            out.push({ url: `/attachments/${s1}/${s2}/${safename}`, safename, originalname: orig, mimetype: proc.mimetype, size: proc.buffer.length });
        }
        res.json(out);
    } catch (e) {
        if (req.core && req.core.logger) req.core.logger.error({ err: e.message }, 'api upload failed');
        res.status(500).json({ message: e.message });
    }
}

module.exports = { middleware, handler, extractApp1, injectApp1, processImage };
