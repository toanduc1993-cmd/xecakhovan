/**
 * image_storage — Lấy MinIO provider (cấu hình quản lý ở System → Settings → Providers,
 * provider_class = 'minio', lưu mã hoá trong DB — ADR-0003). KHÔNG đọc secret từ env nữa.
 * Trả null nếu provider chưa được tạo/cấu hình.
 */
async function getProvider(db, context) {
    const SP = db.getModel('sys.service.provider', context);
    return SP.get_provider('minio'); // null nếu chưa có record 'minio' hoặc lỗi
}

module.exports = { getProvider };
