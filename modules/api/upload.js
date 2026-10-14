const path = require('path');
const fs = require('fs-extra');
const multer = require('multer');
const Jimp = require('jimp');

const {
    MAX_SIZE,
    MAX_FILES,
    validateImageMime,
} = require('template-core/lib/upload');
const { Storage, attachmentKey } = require('template-core/services/storage');

const TMP_DIR = '/tmp/multer';

const storage = multer.diskStorage({ destination: TMP_DIR });
const middleware = multer({
    storage,
    // XECA: tên file từ trình duyệt và app Dart là UTF-8 — mặc định latin1 của multer làm hỏng tiếng Việt
    defParamCharset: 'utf8',
    limits: { fileSize: MAX_SIZE, files: MAX_FILES },
}).array('files', MAX_FILES);

const MAX_DIMENSION = 1920;
const JPEG_QUALITY = 80;

function extractJpegApp1(buf) {
    if (buf.length < 4 || buf[0] !== 0xFF || buf[1] !== 0xD8) return null;
    let i = 2;
    while (i < buf.length - 3) {
        if (buf[i] !== 0xFF) return null;
        const marker = buf[i + 1];
        if (marker === 0xE1) {
            const len = buf.readUInt16BE(i + 2);
            return buf.slice(i, i + 2 + len);
        }
        if ((marker >= 0xE0 && marker <= 0xEF) || marker === 0xFE) {
            const len = buf.readUInt16BE(i + 2);
            i += 2 + len;
        } else {
            return null;
        }
    }
    return null;
}

function resetExifOrientation(app1Seg) {
    const tiffStart = 10;
    if (!app1Seg || app1Seg.length < tiffStart + 8) return app1Seg;
    const seg = Buffer.from(app1Seg);
    if (seg.toString('ascii', 2 + 2, tiffStart) !== 'Exif\0\0') return seg;
    const bo = seg.toString('ascii', tiffStart, tiffStart + 2);
    const isBE = bo === 'MM';
    if (!isBE && bo !== 'II') return seg;
    const u16 = off => isBE ? seg.readUInt16BE(off) : seg.readUInt16LE(off);
    const u32 = off => isBE ? seg.readUInt32BE(off) : seg.readUInt32LE(off);
    const wU16 = (off, v) => isBE ? seg.writeUInt16BE(v, off) : seg.writeUInt16LE(v, off);
    if (u16(tiffStart + 2) !== 0x002A) return seg;
    const ifd0 = tiffStart + u32(tiffStart + 4);
    if (ifd0 + 2 > seg.length) return seg;
    const count = u16(ifd0);
    for (let i = 0; i < count; i++) {
        const entry = ifd0 + 2 + i * 12;
        if (entry + 12 > seg.length) break;
        if (u16(entry) === 0x0112) {
            wU16(entry + 8, 1);
            wU16(entry + 10, 0);
            break;
        }
    }
    return seg;
}

function injectJpegApp1(outBuf, app1Seg) {
    if (!app1Seg || outBuf.length < 2 || outBuf[0] !== 0xFF || outBuf[1] !== 0xD8) return outBuf;
    const normalized = resetExifOrientation(app1Seg);
    return Buffer.concat([outBuf.slice(0, 2), normalized, outBuf.slice(2)]);
}

/**
 * XECA: xác định định dạng ảnh từ magic bytes thay vì Content-Type client gửi. Client Dart `http`
 * (app tài xế) gửi mọi file là application/octet-stream → bị từ chối oan; header cũng không đáng tin.
 * Trả null nếu không phải JPEG / PNG / WebP.
 */
async function sniffImageMime(filePath) {
    const head = Buffer.alloc(12);
    const fd = await fs.open(filePath, 'r');
    let n;
    try {
        ({ bytesRead: n } = await fs.read(fd, head, 0, 12, 0));
    } finally {
        await fs.close(fd);
    }
    if (n >= 3 && head[0] === 0xFF && head[1] === 0xD8 && head[2] === 0xFF) return 'image/jpeg';
    if (n >= 8 && head.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png';
    if (n >= 12 && head.toString('ascii', 0, 4) === 'RIFF' && head.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
    return null;
}

async function compressInPlace(file) {
    const originalBuf = await fs.readFile(file.path);
    const isJpeg = file.mimetype === 'image/jpeg';
    const app1 = isJpeg ? extractJpegApp1(originalBuf) : null;

    const image = await Jimp.read(originalBuf);
    if (image.bitmap.width > MAX_DIMENSION || image.bitmap.height > MAX_DIMENSION) {
        image.scaleToFit(MAX_DIMENSION, MAX_DIMENSION);
    }
    if (isJpeg) {
        image.quality(JPEG_QUALITY);
    }
    let outBuf = await image.getBufferAsync(file.mimetype);
    if (app1) {
        outBuf = injectJpegApp1(outBuf, app1);
    }
    await fs.writeFile(file.path, outBuf);
    file.size = outBuf.length;
}

/**
 * XECA (ADR XK-0007): ghi qua app.storage — đĩa local hoặc GCS/S3/MinIO khi chạy nhiều pod.
 * Key có UUID (attachments/<2>/<2>/<uuid>-<tên>) để hai ảnh trùng tên không ghi đè nhau.
 */
async function saveToStorage(app, file) {
    const storage = app.storage || new Storage(app);
    const { key, url } = await storage.put(attachmentKey(file.originalname), { file: file.path }, { contentType: file.mimetype });
    await fs.remove(file.path);
    return { url, safename: path.basename(key) };
}

async function handler(req, res, next) {
    const app = req.db.app;
    try {
        const files = req.files || [];
        if (!files.length) {
            const e = new Error('Không có tệp nào được tải lên');
            e.status = 400;
            throw e;
        }

        const results = [];
        for (const file of files) {
            file.mimetype = await sniffImageMime(file.path) || 'application/octet-stream';
            validateImageMime(file);
            await compressInPlace(file);
            const { url, safename } = await saveToStorage(app, file);
            results.push({
                url,
                safename,
                originalname: file.originalname,
                mimetype: file.mimetype,
                size: file.size,
            });
        }
        res.json(results);
    } catch (e) {
        for (const file of req.files || []) {
            fs.remove(file.path).catch(() => {});
        }
        res.status(e.status || 500).json({ message: e.message });
    }
}

module.exports = { middleware, handler, sniffImageMime };
