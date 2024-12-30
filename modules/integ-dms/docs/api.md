# LiLog Api Tích hợp DMS
version: 0.1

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