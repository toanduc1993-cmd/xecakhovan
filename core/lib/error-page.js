/**
 * Trang lỗi (YCBS-03 đợt 3, lỗi kiểm thử lab 03/12/2026 số 9 — cách (b)): trang 404 lộ đường dẫn mã nguồn vì máy chạy với
 * env "development" thì trang lỗi in cả vết lỗi (stack) và địa chỉ trang.
 *  - Vết lỗi chỉ hiện khi cấu hình bật riêng `show_error_stack: true` (máy lập trình). Mặc định tắt, kể cả env "development".
 *  - 404: trang tiếng Việt riêng (views/metronic/error404.pug), không có địa chỉ trang, không có vết lỗi. Địa chỉ chỉ ghi vào nhật ký máy chủ.
 *  - Lỗi khác: trang chung như env "production" từ trước.
 */

/** true chỉ khi cấu hình ghi đúng `show_error_stack: true`. */
function showStack(config){
    return !!config && config.show_error_stack === true;
}

/** Lỗi "không tìm thấy trang": thông điệp không chứa địa chỉ (địa chỉ để riêng ở err.url cho nhật ký). */
function notFound(req){
    const err = new Error('Not Found');
    err.status = 404;
    err.url = req && req.url;
    return err;
}

/** Tên trang và dữ liệu dựng trang cho một lỗi (khi không hiện vết lỗi). */
function view(err){
    const status = (err && err.status) || 500;
    if (status === 404) return {name: 'error404', locals: {}};
    if (status === 403) return {name: 'error403', locals: {message: err.message}};
    return {name: 'error', locals: {message: 'Opps! :-(', error: false}};
}

module.exports = {showStack, notFound, view};
