/**
 * Upload ảnh hiện trường — hằng số + helper thuần (Contract §7). Xử lý ảnh (jimp) ở model.
 */
const ALLOWED_MIME = ['image/jpeg', 'image/jpg', 'image/png'];
const ALLOWED_CONTEXT = ['checkin', 'selfie', 'display', 'signboard', 'license', 'note'];
const MAX_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_EDGE = 1600; // px cạnh dài tối đa sau resize

function isAllowedMime(mime) {
    return ALLOWED_MIME.includes(String(mime || '').toLowerCase());
}

function normalizeContext(ctx) {
    return ALLOWED_CONTEXT.includes(ctx) ? ctx : 'note';
}

/**
 * file_id dạng "rt/YYYY/MM/<id>.<ext>" (Contract §7). Tham số rời để test thuần.
 */
function buildFileId(year, month, id, ext) {
    const mm = String(month).padStart(2, '0');
    const e = (ext || 'jpg').replace(/^\./, '');
    return `rt/${year}/${mm}/${id}.${e}`;
}

module.exports = { ALLOWED_MIME, ALLOWED_CONTEXT, MAX_BYTES, MAX_EDGE, isAllowedMime, normalizeContext, buildFileId };
