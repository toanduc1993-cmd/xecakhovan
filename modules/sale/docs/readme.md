# In

## In đơn hàng có combo

- Thêm ```expand_combo: true``` vào cấu hình mẫu in sẽ insert thêm bên dưới các sản phẩm combo thành phần và số lượng của chúng.


## Tích hợp hóa đơn

- Hiện mới tích hợp meinvoice.vn của MISA
- Cấu hình nhà cung cấp hóa đơn theo từng chủ hàng bằng cài đặt ```sale.order.invoice.{owner}```

## Mẫu in

Khi in file excel thì sẽ ưu tiên in các mục không phải mảng trước, rồi mới in các mục là mảng, vì các mục là mảng sẽ làm thay 
đổi địa chỉ của các ô excel.

Tuy nhiên, trong một số trường hợp lại không cần tự động như vậy mà thứ tụ in sẽ được sắp xếp thủ công.
Trong trường hợp này, cần set trường ```no_sort``` ở mục nâng cao trong mẫu in là ```true```