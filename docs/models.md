## Truy cập người dùng đang login

? Nếu base model không làm, thì trong constructor set

```javascript 
//trong constructor
this.app = db.app;

//access
let user = this.app.user;
```

Phân quyền
==========

Mặc định, cần cấp quyền có dạng [model name]_[action] để cho phép thực hiện một hành động với model này.
Để thay đổi, overwrite hàm permissions và trả về giá trị là 1 object, trong đó mỗi thuộc tính tương ứng với
một action. Ví dụ:

```javascript
class MyModel extends Model{
    permissions(){
        return {
            read: true, // everyone have read access, without permission explicitly granted.
            write: "mymodel_write",
            my_method: "mymodel_write",
        }
    }
}
```