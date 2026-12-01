# Phông chứng từ – Tinos

Phiếu xuất kho, tờ khai gửi hàng và trang in biên bản chênh lệch dùng phông **Tinos** (cùng kích thước chữ với Times New Roman,
đủ chữ tiếng Việt có dấu). `Dockerfile` chép các tệp này vào `/usr/share/fonts/truetype/tinos/` rồi chạy `fc-cache`;
`lib/print.js` không in khi máy chủ thiếu một trong bốn kiểu. YCBS-03 gói A (`docs/xeca/spec/SPEC-ycbs03-goi-A-phieu-in-nguoi-nhan.md`).

| Mục | Nội dung |
|---|---|
| Phiên bản | Tinos 1.340 (Copyright 2026 The Tinos Project Authors) |
| Giấy phép | SIL Open Font License 1.1 — `LICENSE.txt` cạnh tệp phông. Được đóng gói cùng phần mềm và nhúng vào PDF |
| Nguồn tệp phông | Kho `google/fonts`, thư mục `ofl/tinos`, commit `ba95515f1333efe9342c2ad988b9c2f6bef6dbad` (27/04/2026, "Replace with OFL release, bump version to 1.340") |
| Nguồn giấy phép | Kho `googlefonts/tinos`, tệp `OFL.txt`, commit `5df023370055d3fe8f05aa288fe0ba9a6928068a` |
| Tải về | 01/12/2026 |

SHA-256:

```
60a0e8ef0c04dd5dd69ffe91025fa2ae5836cbd35600a82ba031977557e2cb61  Tinos-Regular.ttf
393269dbab8899f938db19783eca5eac92eb431f7ae0ab45b8349ca895f1a06b  Tinos-Bold.ttf
5942266ed398b155d7dc23e36833e7ec6be988f2439bdbeb8ef1bede808eaa91  Tinos-Italic.ttf
a5de79f0fe863ea0954757acb3d47b3ccd0a930ce3dd5b97230cd3866790a06e  Tinos-BoldItalic.ttf
cb3382d4643e8b02c12e322c220a3c76a5020d667e4fd4e7c75e744cca6caa6b  LICENSE.txt
```

Kiểm lại: `shasum -a 256 *.ttf LICENSE.txt`. Đổi phông thì sửa đồng thời: tên phông trong `print-templates/*.js`
(rồi sinh lại `.xlsx` trên Linux), `lib/print.js` (`FONT_FAMILY`), `views/bbcl.pug`, `Dockerfile`, tệp này.
