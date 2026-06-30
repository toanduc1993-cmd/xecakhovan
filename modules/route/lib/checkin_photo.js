/**
 * Validator ảnh check-in (D9/QD-09) — logic thuần, dùng CHUNG cho
 * `bt.saleman/checkin` (F1) và `rt.visit/open` (F9). Không phụ thuộc DB.
 *
 * config { required:boolean, maxAgeSec:number } — nguồn cấu hình do caller đọc
 * (bt.saleman đọc res.setting trực tiếp; rt.visit lấy từ buildRules).
 */
const moment = require('moment');

/**
 * Ném Error nếu vi phạm chính sách ảnh check-in:
 *  - thiếu photo_id khi bắt buộc
 *  - thiếu photo_taken_at
 *  - ảnh quá cũ so với thời điểm check-in (chống ảnh chụp sẵn / chọn từ thư viện)
 * @param {{required:boolean, maxAgeSec:number}} config
 * @param {{photo_id?:string, photo_taken_at?:string|Date, at?:string|Date}} input
 */
function assertCheckinPhoto(config, input) {
    if (!config || !config.required) return;
    const { photo_id, photo_taken_at, at } = input || {};
    if (!photo_id) throw new Error('Bắt buộc chụp ảnh điểm bán khi check-in');
    if (!photo_taken_at) throw new Error('Thiếu thời điểm chụp ảnh (photo_taken_at)');
    const maxAgeSec = config.maxAgeSec || 180;
    const base = at ? moment(at) : moment();
    const ageSec = Math.abs(base.diff(moment(photo_taken_at), 'seconds'));
    if (ageSec > maxAgeSec) {
        throw new Error(`Ảnh quá cũ (${ageSec}s > ${maxAgeSec}s) — phải chụp mới khi check-in`);
    }
}

module.exports = { assertCheckinPhoto };
