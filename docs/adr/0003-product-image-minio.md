# ADR-0003 — Quản lý ảnh sản phẩm (gallery) + lưu trên MinIO

- **Trạng thái:** Accepted
- **Ngày:** 2026-07-14
- **Bối cảnh:** BRD §4.3 (App Member) — SP cần ảnh đại diện + gallery ảnh phụ, lưu object storage/CDN.
- **Người duyệt:** Arch Lead

## Bối cảnh
`product` chỉ có 1 cột `image` (VARCHAR 500) → không đủ cho **gallery nhiều ảnh** (BRD PDP-02). Lưu trữ hiện tại là **đĩa local** (`multer`+`jimp` → `public/attachments`), không phải object storage như BRD yêu cầu.

## Quyết định
1. **Bảng mới `product_image`** (nhiều ảnh / SKU): `product_id`, `url`, `object_key`, `is_default`, `sort_order`, + source-tracking. Giữ `product.image` làm **ảnh mặc định denormalized** (backward-compat: saleman/sale/catalog đọc `product.image`).
2. **Lưu ảnh trên MinIO** (object storage, đúng định hướng BRD "object storage/CDN"). Dep mới **`minio`** (đã duyệt). Cấu hình qua **Service Provider** (`System → Settings → Providers`, `provider_class='minio'`) — lưu **MÃ HOÁ** trong `sys_service_provider` (không env, không hardcode secret). Provider `modules/system/providers/minio.js` giữ client + `putObject`/`removeObject`/`publicUrl`. Code đọc qua `sys.service.provider.get_provider('minio')`.
   - config: `endPoint, port, useSSL, accessKey, secretKey, bucket, publicUrl`.
   - **Lab đã dựng sẵn**: bucket `btnet-products` (public-read), svcacct scoped, endpoint `https://minio.lab.liberico.com.vn`.
3. **Upload**: admin gửi file → BE (multer memory) → `jimp` chuẩn hoá (resize/nén) → `minio.putObject(bucket, key)` → tạo `product_image` row; nếu `is_default` → cập nhật `product.image = publicUrl`.
4. **API**:
   - Catalog trả `product.image` (ảnh mặc định) — sẵn có.
   - `bt.member.catalog/product_images` → toàn bộ ảnh của SKU (gallery).

## Hệ quả
- MinIO chưa cấu hình → storage lib ném lỗi rõ (không upload âm thầm). Ảnh cũ ở `product.image` (URL bất kỳ) vẫn hiển thị.
- Ops: cần dựng MinIO server + bucket + policy public-read (hoặc CDN trước MinIO). Secret chỉ ở env, không commit.
- Xoá ảnh: xoá row + `minio.removeObject`; nếu là default → chọn ảnh khác làm default (hoặc null).
