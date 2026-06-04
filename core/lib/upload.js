const path = require('path');

const MIME_IMAGES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_SIZE = 10 * 1024 * 1024;
const MAX_FILES = 10;

function validateImageMime(file) {
    if (!MIME_IMAGES.includes(file.mimetype)) {
        const e = new Error('Định dạng ảnh không hợp lệ. Chỉ chấp nhận JPEG, PNG, WebP.');
        e.status = 400;
        throw e;
    }
}

function buildPublicUrl(file) {
    const ext = path.extname(file.originalname);
    const name = file.originalname.slice(0, -ext.length || undefined);
    const safename = name.replace(/[^a-z0-9]/gi, '_').toLowerCase() + ext;
    return {
        url: `/attachments/${file.filename.substr(0, 2)}/${file.filename.substr(2, 2)}/${safename}`,
        safename,
        relativeDir: path.join('public/attachments', file.filename.substr(0, 2), file.filename.substr(2, 2)),
    };
}

module.exports = {
    MIME_IMAGES,
    MAX_SIZE,
    MAX_FILES,
    validateImageMime,
    buildPublicUrl,
};
