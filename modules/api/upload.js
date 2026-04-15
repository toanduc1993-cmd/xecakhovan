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

async function compressInPlace(file) {
    const image = await Jimp.read(file.path);
    if (image.bitmap.width > MAX_DIMENSION || image.bitmap.height > MAX_DIMENSION) {
        image.scaleToFit(MAX_DIMENSION, MAX_DIMENSION);
    }
    if (file.mimetype === 'image/jpeg') {
        image.quality(JPEG_QUALITY);
    }
    await image.writeAsync(file.path);
    const stat = await fs.stat(file.path);
    file.size = stat.size;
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
