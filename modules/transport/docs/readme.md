# Module Vận Chuyển

## In chuyến

Để in chuyến theo dạng tổng hợp, sử dụng cấu hình nâng cao như sau

```json
{
    "combine": true
}
```

Khi đó, ngoài ```lines```, sẽ có thêm trường ```combined_lines``` là tổng dòng trong tất cả các vận đơn thuộc chuyến.
Mỗi dòng này sẽ có các trường sau: ```product```, ```product_code```, ```weight```, ```quantity```, ```orders```.