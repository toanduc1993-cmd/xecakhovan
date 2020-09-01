# 

## Thêm Menu cho trang

Sửa phần yaml của file frontend/layout.pug thêm menu trong phần contents. Thêm code hiện thị menu.

Kết quả được file như sau:
```pug
//-YAML
  contents:
  - header
  - menu
  collections:
  - banner
  isLayout: true
//--
nav
  ul
    for item in menu.tree
      li 
        a(href=item.url) #{item.text}
        if item.children && item.children.length
          ul
          for sub in item.children
            li 
              a(href=sub.url) #{sub.text}
block body
```
Truy cập admin: Giao diện > Nội dung > Tạo 1 nội dung mới với kiểu là Tree, thêm nội dung như sau:
```
[Home](/)
[Test page](/page/test)
  [Sub menu 1](/#sub1)
  [Sub menu 2](/#sub2)
```

Truy cập admin: Giao diện > Trang > Chọn chỉnh sửa trang có id là frontend.

Chọn menu là nội dung vừa mới tạo.

Truy cập [http://localhost:3400/page/test2]


## Thêm danh sách ảnh vào trang

Sửa phần yaml của file frontend/test_layout.pug, thêm code hiện thị ảnh.

Kết quả được file như sau:
```pug
//-YAML
  contents:
  - main
  collections:
  - banner
  layout: frontend
//--
extends ./layout
block body
  h2 main content: #{main.title}
  for b in banner.items
    a(href=b.url)
      img(src=b.file, alt=b.text)
```
Truy cập admin: Giao diện > Ảnh/Banner > Tạo 1 bộ sưu tập và thêm các items, ảnh.

Truy cập admin: Giao diện > Trang > Chọn chỉnh sửa trang có id là test2.

Chọn banner là bộ sưu tập mới tạo.

Truy cập [http://localhost:3400/page/test2]

## Tự thêm plugin
TODO

## Tự thêm extension
TODO

