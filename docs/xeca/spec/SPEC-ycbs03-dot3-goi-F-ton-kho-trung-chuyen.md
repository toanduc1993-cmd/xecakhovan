# Đặc tả – YCBS-03 đợt 3, Gói F: Nhập, xuất, tồn kho trung chuyển (YC3-08; tài liệu mục 10)

Lilog vẫn là sổ tồn kho. XECA chỉ đọc qua cổng của gói, **không sửa số trên Lilog**.

| Mục | Nội dung |
|---|---|
| Kho mã | `integ-XECA` 2.2.0 (cổng nhật ký, cổng tra tồn thêm trường), `xecakhovan` (màn Tồn kho trung chuyển, bảng mới `kv_stock_report`) |
| Thiết lập | XECA `xeca-khovan.hub_inventory.enabled` (mặc định `false`; menu đọc lúc khởi động — bật xong khởi động lại). Tắt: không menu, trang và CSV 404, hàm từ chối |
| Thứ tự | Gói 2.2.0 có cổng nhật ký; màn XECA cần gói này (tab Tồn hiện tại dùng cổng tra tồn cũ nên chạy được với gói cũ) |

## 1. Gói (mục 10.1)

- **Cổng nhật ký** `GET /integ/xeca/:provider/journal?warehouse=&from=&to=`: cùng token, cùng phạm vi với cổng tra tồn (chỉ kho đang khai là kho
  trung chuyển), tối đa 31 ngày, ngày theo giờ Việt Nam. Mỗi dòng: thời điểm, loại (nhap / xuat / dieu_chinh — phiếu loại 11 "Nhập điều chỉnh",
  21 "Xuất điều chỉnh"), mã phiếu kho, mã vận đơn, mã yêu cầu XECA, mã hàng, tên, lô, hạn dùng, số lượng theo đơn vị cơ bản (nhập dương, xuất âm),
  đơn vị. Nhập theo ngày nhập (`receive_date`) của dòng có kho đích là kho trung chuyển; xuất theo ngày xuất (`ship_date`) của dòng có kho nguồn
  là kho trung chuyển; dòng xuất giữ lô (chặng 2) tách theo từng lô đang giữ. Bỏ chuyển trong cùng kho.
- **Cổng tra tồn** trả thêm `held` (đang giữ cho lệnh giao chặng 2, chưa xuất) và `items_per_box` (trường thêm; XECA cũ bỏ qua). Lô giữ hết vẫn
  có dòng (khả dụng 0).

## 2. XECA (mục 10.2) — `lib/hub-inventory.js`, `models/kv.stock.report.js`, `views/hub-inventory.pug`

1. **Tồn hiện tại:** mặt hàng, lô, hạn dùng, **tồn thực tế = khả dụng + đang giữ** (giữ lô không phải xuất), đang giữ, khả dụng, đơn vị; số kiện
   quy đổi (tồn thực tế ÷ quy cách, 2 chữ số) **chỉ khi bật số kiện** `xeca-khovan.packs.enabled` (quy tắc sau lỗi lab số 1); thời điểm lấy số; nút
   tải lại (bỏ bộ nhớ đệm 5 phút).
2. **Nhật ký nhập xuất** (≤ 31 ngày, mỗi dòng liên kết yêu cầu XECA) và **Nhập – xuất – tồn** theo mặt hàng, lô, hạn dùng: tồn cuối kỳ = tồn thực tế
   hiện tại − biến động sau kỳ; tồn đầu kỳ = cuối kỳ − nhập + xuất − điều chỉnh ⇒ **đầu kỳ + nhập − xuất + điều chỉnh = cuối kỳ** từng dòng; từ ngày
   tối đa 93 ngày trước hôm nay (nhật ký lấy theo đoạn 31 ngày). **Xuất Excel**: CSV UTF-8 có BOM (quyết định số 29).
3. **Đối chiếu tồn và "Báo lệch tồn":** nhập số đếm thực tế từng lô; so với tồn thực tế Lilog (tra mới); có lệch thì lập phiếu `BLT-YYMMDD-nnn`
   (bảng `kv_stock_report`, chỉ các dòng lệch) và gửi Telegram nhóm XECA, nhóm kho trung chuyển, nhóm BTCOM. Không sửa Lilog.
4. **Phạm vi:** người thuộc kho trung chuyển chỉ kho của mình (Vận hành đối tác); không thuộc kho nào mà có quyền xem tất cả thì mọi kho (Vận hành XECA).

## 3. Tiêu chí nghiệm thu

| Tiêu chí | Kiểm |
|---|---|
| Số tồn trên XECA bằng số Lilog cùng thời điểm | Cặp bản thử: kho SN khớp từng lô (04/12) |
| Đầu kỳ + nhập − xuất = cuối kỳ cho từng mặt hàng, lô | `test_hub_inventory.js` (đẳng thức, cuối kỳ hôm nay = tồn thực tế); cặp: 9 dòng đúng, không dòng âm |
| Đối tác không thấy kho đối tác khác | `test_hub_inventory.js`; cặp: Vận hành đối tác bị từ chối kho IT_HUB_VM |

Phát hiện khi chạy cặp (đã sửa trước khi commit): dòng xuất chặng 2 không mang lô và tồn khả dụng đã trừ phần đang giữ làm tồn đầu kỳ âm.
