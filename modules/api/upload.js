const path = require('path');
const fs = require('fs-extra');
const multer = require('multer');
const Jimp = require('jimp');

const {
    MAX_SIZE,
    MAX_FILES,
    validateImageMime,
    buildPublicUrl,
} = require('template-core/lib/upload');

const TMP_DIR = '/tmp/multer';

const storage = multer.diskStorage({ destination: TMP_DIR });
const middleware = multer({
    storage,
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

function injectJpegApp1(outBuf, app1Seg) {
    if (!app1Seg || outBuf.length < 2 || outBuf[0] !== 0xFF || outBuf[1] !== 0xD8) return outBuf;
    return Buffer.concat([outBuf.slice(0, 2), app1Seg, outBuf.slice(2)]);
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

async function moveToPublic(app, file) {
    const { url, safename, relativeDir } = buildPublicUrl(file);
    const destDir = path.join(app.app_dir, relativeDir);
    await fs.ensureDir(destDir);
    await fs.move(file.path, path.join(destDir, safename), { overwrite: true });
    return { url, safename };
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
            validateImageMime(file);
            await compressInPlace(file);
            const { url, safename } = await moveToPublic(app, file);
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

module.exports = { middleware, handler };
