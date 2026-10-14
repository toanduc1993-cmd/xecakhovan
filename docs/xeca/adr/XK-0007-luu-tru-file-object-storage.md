# ADR XK-0007 — Lưu trữ file: đĩa local hoặc object storage (GCS / S3 / MinIO)

- **Trạng thái:** Proposed (phương án và phạm vi chốt với người dùng 14/10/2026; chờ Arch Lead)
- **Ngày:** 2026-10-14
- **Người duyệt:** Arch Lead
- **Liên quan:** SPEC-xeca-khovan-v1 §10, SPEC-trien-khai-gcp

## Bối cảnh

Production chạy **2 pod ngay từ đầu** trên GKE (SPEC-trien-khai-gcp). App kế thừa Lilog đang ghi file người dùng ra đĩa local của process:

| Nội dung | Chỗ ghi |
|---|---|
| Ảnh tài xế (b7, b9, b19…) tải qua API | `public/attachments/` (`modules/api/upload.js`) |
| Ảnh và file đính kèm tải trên web (ghi chú, thông báo, ảnh checkpoint) | `/tmp/multer`, chuyển đi ở request sau (`res.notes`) hoặc **không chuyển** (ảnh checkpoint trên web — lỗi đang có) |
| Ảnh tài xế gửi qua bot Telegram | `public/attachments/` (`core/services/fs.js mv_to_public`) |
| Mẫu in Excel người dùng tải lên | `assets/print-templates/` |
| File của trình quản lý file elFinder (ảnh đại diện, ảnh TinyMCE) | `public/content/` |
| File Excel nhập 2 bước (xem trước → nhập) | `/tmp/multer`, đọc lại ở request sau |

Với 2 pod, file ghi ở pod này không có ở pod kia. Cụm GKE chưa bật Workload Identity, GCS FUSE CSI hay Filestore CSI. Bật chúng là thay đổi hạ tầng trên cụm production đang chạy hệ nhà xe.

## Phương án đã xét

| Phương án | Kết luận |
|---|---|
| GCS FUSE CSI + node pool riêng | Cần bật Workload Identity và add-on trên cụm production. Không chọn |
| Filestore (NFS) | Tối thiểu 1 TiB, khoảng 200 USD/tháng. Không chọn |
| Tự chạy NFS server trong pod | NFS chết thì cả 2 pod lỗi. Không chọn |
| **Sửa code ghi qua lớp lưu trữ có thể cấu hình** | **Chọn** |

## Quyết định

1. **Lớp lưu trữ chung `core/services/storage.js`** (`app.storage`). Mọi chỗ ghi/đọc file người dùng ở trên đi qua lớp này.
   - **Mặc định là đĩa local**, đường dẫn giữ như hiện nay. Dev và local không phải cấu hình gì.
   - Có bản ghi Service Provider **id `file-storage`, class `object-storage`** đã cấu hình đủ thì chuyển sang object storage.
2. **Một provider cho cả GCS, AWS S3 và MinIO** qua API tương thích S3, dùng thư viện **`minio` đã có** trong `package.json`. **Không thêm dependency.**
   - GCS dùng cổng XML API tương thích S3 (`storage.googleapis.com`) với **khoá HMAC** của một service account riêng. Không cần Workload Identity trên cụm.
   - Thông tin kết nối lưu mã hoá trong `sys_service_provider`, sửa trên UI như các provider khác. Không đặt trong `config/`.
3. **Key trong bucket = đường dẫn logic hiện tại** (`attachments/…`, `content/…`, `print-templates/…`). URL đã lưu trong DB (`kv_checkpoint.photos`, nội dung markdown của `res_notes`, `res_party.avatar`) **không phải đổi**.
4. **Đọc file:** route `/attachments/*` và `/content/*` trả **302 sang URL ký tạm** (mặc định 15 phút). Bucket để private. Ai có URL vẫn xem được như hiện nay (giữ hành vi cũ — app tài xế và Lilog mở ảnh qua URL).
5. **Không âm thầm quay về đĩa local** khi object storage đã cấu hình mà lỗi. Thao tác ghi báo lỗi để người dùng thử lại. Nếu quay về local, file sẽ chỉ nằm trên một pod.
6. **elFinder tắt khi đang dùng object storage.** Ô chọn file (`file-input`, dùng cho ảnh đại diện) chuyển sang tải thẳng lên `/system/upload`.
7. **Sự kiện gửi Lilog mang URL ảnh đầy đủ** (`https://<domain>/attachments/…`) theo setting `xeca-khovan.public_url`. DB vẫn lưu đường dẫn tương đối.

## Hệ quả

- Phải sửa module kế thừa: `core` (storage, route đọc file, `upload.js`), `api` (upload), `system` (upload, ghi chú, mẫu in, nhập Excel, elFinder, `file-input`), `telegram` (ảnh bot). Mỗi chỗ ghi comment nêu lý do, gom thành commit riêng để có thể PR ngược upstream Lilog.
- Ảnh đi thẳng từ bucket tới trình duyệt và app, không qua pod.
- Chạy được nhiều pod. Khi cụm bật Workload Identity sau này, chỉ cần thêm cách xác thực vào provider, không phải sửa nơi gọi.
- DB lab/dev đã có file trên đĩa: chạy `scripts/xk/storage-sync.js` để đẩy lên bucket trước khi bật provider.
- Kèm theo: sửa lỗi ảnh checkpoint tải từ web bị 404, lỗi trùng tên file ghi đè nhau, và các chỗ ghi DB trước khi ghi file xong.
