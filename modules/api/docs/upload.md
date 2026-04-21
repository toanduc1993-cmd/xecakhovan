# API Upload ảnh (POD - Proof of Delivery)

Endpoint cho mobile app upload ảnh khi giao vận đơn. Ảnh sau khi upload sẽ được gắn vào đơn hàng qua bước `tp-trip/deliver`.

## 1. Endpoint

```
POST /api/v1/upload
```

## 2. Authentication

JWT Bearer token (lấy qua `POST /api/v1/login`, refresh qua `POST /api/v1/refresh-token`).

```
Authorization: Bearer <token>
```

## 3. Request

- **Content-Type**: `multipart/form-data`
- **Field name**: `files` (cho phép nhiều file trong cùng một request)
- **Định dạng chấp nhận**: `image/jpeg`, `image/png`, `image/webp`
- **Giới hạn**:
  - Tối đa **10 file** / request
  - Tối đa **10 MB** / file (trước khi server compress)

### Ví dụ curl

```bash
curl --location 'https://lilog-test.ipcoms.com.vn/api/v1/upload' \
  --header 'Authorization: Bearer <token>' \
  --form 'files=@"/path/to/photo1.jpg"' \
  --form 'files=@"/path/to/photo2.jpg"'
```

### Ví dụ JavaScript (fetch)

```js
const form = new FormData();
for (const file of selectedFiles) {
  form.append('files', file);
}
const res = await fetch('/api/v1/upload', {
  method: 'POST',
  headers: { Authorization: `Bearer ${token}` },
  body: form,
});
const urls = await res.json();
```

## 4. Response

### 200 OK

Trả về array theo đúng thứ tự file đã gửi. Mỗi phần tử:

```json
[
  {
    "url": "/attachments/a3/f1/photo1.jpg",
    "safename": "photo1.jpg",
    "originalname": "photo1.jpg",
    "mimetype": "image/jpeg",
    "size": 187432
  },
  {
    "url": "/attachments/b7/2c/photo2.jpg",
    "safename": "photo2.jpg",
    "originalname": "photo2.jpg",
    "mimetype": "image/jpeg",
    "size": 201118
  }
]
```

**Lưu ý về `size`**: đây là kích thước sau khi server resize (max 1920px cạnh dài) và nén JPEG quality 80 — thường nhỏ hơn đáng kể so với file gốc.

**Lưu ý về `url`**: là đường dẫn relative — full URL = `https://<host>` + `url`. Ảnh là public (không cần token khi view).

### Các mã lỗi

| Status | Trường hợp | `message` |
|---|---|---|
| 400 | Không có file trong body | `Không có tệp nào được tải lên` |
| 400 | File không phải ảnh hợp lệ | `Định dạng ảnh không hợp lệ. Chỉ chấp nhận JPEG, PNG, WebP.` |
| 400 | Gửi > 10 file hoặc file > 10MB | (multer tự sinh message) |
| 401 | Thiếu/sai token | (passport reject) |
| 500 | Lỗi server khi ghi file / compress | `<detail>` |

Body lỗi:
```json
{ "message": "<mô tả lỗi>" }
```

## 5. Gắn ảnh vào đơn khi giao hàng

Sau khi upload xong, dùng URL nhận được để gọi tiếp API xác nhận giao:

### Giao thành công

```bash
curl --location 'https://lilog-test.ipcoms.com.vn/api/v1/tp-trip/deliver' \
  --header 'Authorization: Bearer <token>' \
  --header 'Content-Type: application/json' \
  --data '[
    <line_id>,
    "<address>",
    {
      "images": [
        "/attachments/a3/f1/photo1.jpg",
        "/attachments/b7/2c/photo2.jpg"
      ]
    }
  ]'
```

Trong đó:
- `<line_id>`: ID của `tp_trip_line` (dòng đơn trong chuyến).
- `<address>`: ID địa chỉ điểm giao hiện tại. **Truyền `null` nếu giao đến điểm cuối của đơn** — server sẽ tự cập nhật trạng thái đơn hàng sang "Đã giao". Chỉ truyền ID (integer) cụ thể nếu là điểm giao trung gian (ít dùng trên mobile).
- `images`: array **URL đã nhận từ `/api/v1/upload`**.

### Giao không thành công

```bash
curl --location 'https://lilog-test.ipcoms.com.vn/api/v1/tp-trip/delivery_failed' \
  --header 'Authorization: Bearer <token>' \
  --header 'Content-Type: application/json' \
  --data '[
    <line_id>,
    "<address>",
    {
      "notes": "Khách không nhận hàng",
      "images": [
        "/attachments/a3/f1/photo1.jpg"
      ]
    }
  ]'
```

Ảnh sẽ được gắn vào ghi chú (`res.notes`) của đơn hàng tương ứng — hiển thị được trên web admin ở tab ghi chú của đơn.

## 6. Flow khuyến nghị cho mobile

1. Driver chụp ảnh (có thể chụp nhiều ảnh) — lưu tạm trong app.
2. Ngay khi có kết nối, gọi `POST /api/v1/upload` với tất cả ảnh đã chụp cho lần giao đó. Nhận lại array URL.
3. Khi driver bấm **"Xác nhận giao"** → gọi `POST /api/v1/tp-trip/deliver` với `images: [<array URL>]`.
4. **Bắt buộc ít nhất 1 ảnh** — mobile FE cần disable nút Xác nhận đến khi có ảnh (backend không validate để giữ tương thích với web).

### Xử lý lỗi

- Nếu `/api/v1/upload` fail → hiển thị retry, **không** cho bấm Xác nhận.
- Nếu upload thành công nhưng `/tp-trip/deliver` fail → giữ URLs đã upload, cho retry bước deliver (URL vẫn còn, không cần upload lại).
- Nếu driver hủy không giao nữa sau khi đã upload → URL thành orphan trên server, không ảnh hưởng. Server có backup policy riêng.

## 7. Ghi chú kỹ thuật

- Ảnh được server resize về tối đa 1920px cạnh dài và nén JPEG quality 80 → mobile không cần compress trước khi gửi. Gửi ảnh gốc để đảm bảo chất lượng.
- **EXIF metadata (GPS, timestamp) được giữ nguyên** đối với ảnh JPEG (server extract APP1 segment từ ảnh gốc và inject lại vào ảnh sau khi compress). Ảnh PNG/WebP: EXIF có thể không được giữ — khuyến nghị mobile gửi JPEG cho POD.
- URL ổn định, không hết hạn. Không cần token để view ảnh.
