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

## Tạo đơn 

```bash
curl --location 'https://lilog-test.ipcoms.com.vn/api/v1/execute' \
--header 'Content-Type: application/json' \
--header 'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOjIsInBlcm1pc3Npb24iOiIiLCJleHAiOjE2OTg4OTE2NDYsImlhdCI6MTY5ODg5MDc0Nn0.WPMa7-UJxrfhZUg24Oha-gPjzm1b39bWRT0O1gB7oJE' \
--data '{
    "model": "utop.sale.order",
    "method": "create",
    "args": [
        {
            "payment_method": 1,
            "payment_status": 1,
            "discount": 5453.5,
            "billing_name": "le trung duc",
            "billing_address": "abc",
            "billing_ward_id": 1,
            "billing_notes": null,
            "shipping_name": "le trung duc",
            "shipping_address": "abdc",
            "shipping_ward_id": 1,
            "shipping_notes": null,
            "shipping_mobile": "0989456122",
            "code": "DH.2310.0292",
            "total_receivable": 139750,
            "shipping_fee": 0,
            "lines": [
                {
                "id": 2249,
                "order_code": 1103,
                "sku": "ABC",
                "quantity": 1,
                "price": 65000,
                "discount": 0
                }
            ]
        }
    ]
}'
```
