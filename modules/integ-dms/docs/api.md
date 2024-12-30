# LiLog Api Tích hợp DMS
version: 0.3

## Đăng nhập

Lấy token để xác thực các api request.

```bash
curl --location 'https://lilog-test.ipcoms.com.vn/api/v1/login' \
--header 'Content-Type: application/json' \
--data '{
    "username": "username",
    "password": "password"
}'
```

## Tạo đơn sale in

```bash
curl --location 'https://lilog-test.ipcoms.com.vn/api/v1/execute' \
--header 'Content-Type: application/json' \
--header 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOjIsInBlcm1pc3Npb24iOiIiLCJleHAiOjE2OTg4OTE2NDYsImlhdCI6MTY5ODg5MDc0Nn0.WPMa7-UJxrfhZUg24Oha-gPjzm1b39bWRT0O1gB7oJE' \
--data '{
    "model": "dms.sale.order",
    "method": "create",
    "args": [
        {
            "nguoi_yc": "Admin Btnet",
            "nhom_pb": "An Giang",
            "trang_thai_phieu": "Chờ duyệt",
            "ma_phieu_ycmh": "YCMH_000402023",
            "ma_ben_mua": "NPP 1",
            "ten_ben_mua": "NPP Minh Nam",
            "sdt": "",
            "dia_chi": "",
            "ngay_yc": "2023-10-17T17:00:00.000Z",
            "ngay_giao_hang_du_kien": "2023-10-17T17:00:00.000Z",
            "tong_tien": 2800000,
            "ngay_tao": "2023-10-19T05:27:52.899Z",
            "nguoi_tao": "Admin Btnet",
            "ngay_sua": "2023-10-19T05:27:52.899Z",
            "nguoi_sua": "Admin Btnet",
            "ngay_duyet": "",
            "nguoi_duyet": "",
            "dien_giai": "",
            "san_pham": [
                {
                    "ma_sp": "BOTCANH02",
                    "ten_sp": "Bột canh iốt – Siêu tiết kiệm 190g",
                    "ten_dvt": "Thùng",
                    "ma_kho_xuat": "KHO1",
                    "so_luong": "15",
                    "don_gia": "175000",
                    "thanh_tien": 2625000,
                    "chiet_khau": "52500",
                    "vat": "",
                    "ghi_chu": "",
                    "is_km": false,
                    "ctkm": ""
                }
            ],
            "san_pham_km": [],
            "chiet_khau": 0,
            "tong_ck_sp": 56000,
            "ma_nv_dat": "Ádmin",
            "ma_nguoi_tao": "Ádmin",
            "ma_nguoi_sua": "Ádmin"
        }
    ]
}'
```

## Tạo đơn sale out

```bash
curl --location 'https://lilog-test.ipcoms.com.vn/api/v1/execute' \
--header 'Content-Type: application/json' \
--header 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOjIsInBlcm1pc3Npb24iOiIiLCJleHAiOjE2OTg4OTE2NDYsImlhdCI6MTY5ODg5MDc0Nn0.WPMa7-UJxrfhZUg24Oha-gPjzm1b39bWRT0O1gB7oJE' \
--data '{
    "model": "dms.sale.order",
    "method": "create_sale_out",
    "args": [
        {
        "trang_thai": "Đã duyệt",
        "ma_phieu": "DHEK07423MW2022",
        "ma_kh": "KH001230",
        "dien_giai": "",
        "ten_kh": "TP. Chị Xuân combo",
        "dia_chi": "test",
        "sdt": "01234567898",
        "ngay_dat": "2022-11-16T17:00:00.000Z",
        "ma_nhom": "01-THANHHOA",
        "ten_nhom": "01-THANHHOA",
        "ma_nv_dat": "NV1_TH",
        "ten_nguoi_dat": "test1",
        "ma_nv_duyet": "",
        "nguoi_duyet": "",
        "ngay_duyet": "",
        "ngay_du_kien_giao_hang": "2022-12-08T09:36:38.674Z",
        "ngay_tao": "2022-12-08T09:36:38.674Z",
        "nguoi_tao": "Test API update",
        "ngay_sua": "2022-12-08T09:36:38.674Z",
        "nguoi_sua": "Test API update",
        "tong_tien_hang": 18000,
        "tong_tien_vat": 0,
        "tong_ck_sp": 0,
        "ck_don_hang": 1000,
        "phai_thanh_toan": "17000",
        "san_pham": [
            {
            "stt": 1,
            "ma_sp": "",
            "ten_sp": "Anginovag(Hôp 1lo 10ml)",
            "ten_dvt": "Thùng",
            "ma_kho_xuat": "",
            "so_luong": "1",
            "don_gia": "0",
            "thanh_tien": 0,
            "chiet_khau": "0",
            "vat": "20",
            "ghi_chu": "",
            "is_km": false,
            "ctkm": ""
            },
            {
            "stt": 2,
            "ma_sp": "00008",
            "ten_sp": "Bio baby ăn ngon Vkgold (Hộp 20 gói)",
            "ten_dvt": "Thùng",
            "ma_kho_xuat": "HoaiNT SP1223",
            "so_luong": "1",
            "ghi_chu": "",
            "is_km": true
            }
          ]
        }
    ]
}'
```

## Công nợ

```bash
curl --location 'https://lilog-test.ipcoms.com.vn/api/v1/execute' \
--header 'Content-Type: application/json' \
--header 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOjUsInBlcm1pc3Npb24iOiIiLCJleHAiOjE2OTk0OTY5MTIsImlhdCI6MTY5OTQ5NjAxMn0.u9alw__7HgkhQJae9HG8-7zkCrNTVZzOwe2xN23-khQ' \
--header 'Cookie: connect.sid=s%3Apc9pi7QhCAtoXParDGYT3HJBU1-d6rSK.3PskMg1KPlmiIG5HeiadFny0xo%2FWT2sX0YX6qzfKze4' \
--data '{
    "model": "dms.customer",
    "method": "get_liability",
    "args": [
        "KH100010"
    ]
}'
```