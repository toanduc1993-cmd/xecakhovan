## Truy cập người dùng đang login

? Nếu base model không làm, thì trong constructor set

```javascript 
//trong constructor
//khi được gọi từ common, thì có thể access user hiện tại bằng
let user = this.user 

//khi gọi từ các nguồn khác thì this.user có thể có hoặc không có giá trị.
```
Các trường có thể import
========================
Mặc định các trường đều có thể import. Nếu muốn một trường nào đó không thể import, thêm: importable = false
vào trong định nghĩa trường đó.

Danh sách các trường import được truy vấn bằng hàm ```importable_fields```. override hàm này nếu cần các logic riêng.
Override hàm ```_import``` khi cần.

Các trường có thể export
========================
Export tất cả các trường. Export gọi hàm ```read``` để lấy dữ liệu

Các trường trong tìm kiếm
=========================

Hàm ```get_fields``` trả về danh sách các trường, và định nghĩa của chúng. Hàm này cung cấp dữ liệu cho phần tạo domain
tìm kiếm ở frontend.
Nếu một trường có dạng là select box, có thể thêm ```options``` vào định nghĩa của nó. Khi đó, frontend sẽ render 1 select
box thay vì textbox. options có là một mảng các object có 2 thuộc tính là id và text dùng làm giá trị và hiện thị.


Phân quyền
==========

Mặc định, cần cấp quyền là id của phân quyền để cho phép thực hiện một hành động với model này.
Để thay đổi, overwrite hàm permissions và trả về giá trị là 1 object, trong đó mỗi thuộc tính tương ứng với
một action. Ví dụ:

```javascript
const action = require('./auth')
class MyModel extends Model{
    permissions(){
        return {
            read: true, // everyone have read access, without permission explicitly granted.
            write: "mymodel_write",
            my_method: action.SOMETHING.id,
        }
    }
}
```