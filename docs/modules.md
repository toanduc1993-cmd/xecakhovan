# MODULES

## Cấu trúc

Mỗi module là một thư mục trong /modules có cấu trúc như sau:

```
/modules/name/                  // root 
/modules/name/models/           // chứa database models. bao gồm cả business logic
/modules/name/views             // chứa views (pug)
/modules/name/index.js          // định nghĩa module
```

Trong file index, cần làm các việc sau

```javascript
//includes dependency
const core = require('template-core'), 
    NavigationBuilder = core.NavigationBuilder,
    RouteBuilder = core.RouteBuilder;

//định nghĩa module
const p = require('./auth');
var root = {
    //id, trùng với trên folder
    id: 'vehicle',
    //url prefix 
    prefix: "/admin/vehicle",
    //tên
    name: 'Car Booking',
    //các phân quyền module này có.
    permissions: p,
    //tên url mở đầu
    startpage: 'vh-home',
    router: core.Router(),
    //các models. lưu ý, chỉ các top level model mới cần đăng ký ở đây.
    models: ['vh.driver', 'vh.vehicle', 'vh.book', 'vh.journal']
};

//định nghĩa các url và nav menu
var nav = new NavigationBuilder();
var rt = new RouteBuilder(root.prefix);
//module yêu cầu user đăng nhập.
root.router.use(core.auth.authenticated);
root.router.use(function(req, res, next){
    //tạo nav và các biến chung cho module
    res.locals.moduleNavigations = nav.build(req);
    res.locals.moduleName = root.name;
    res.locals.homeUrl = "vh-home";
    next();    
})
//đăng ký các controller
const controller = require('./controller');
rt.get('vh-home', '/', controller.home);

rt.build(root.router);
//đăng ký menu
nav.register([
    {parent: 'root', id: 'vh-home', url: "vh-home", text: 'Xe', p: p.VIEW},
    {parent: 'root', id: 'vh-setting', url: '#', text: 'Settings', p: p.MANAGE},
    {parent: 'vh-setting', id: 'vh-vehicle', url: 'vh-vehicle', text: 'Xe', p: p.MANAGE},
]);
//module này có trang ở portal, đăng ký menu.
root.portalnav = [
    {parent: 'root', id: 'vh-home', url: "portal-page", text: "Đặt xe", params: {module: 'vehicle', page: 'book'}}
]

module.exports = root;
```

### Lưu ý

trong các controller, khi render view, thì sử dụng như ví dụ sau. Trong đó ```vehicle:``` là tên module. phần phía sau là tên file.

```javascript
res.render('vehicle:book')
res.redner('vehicle:sub/view')
```