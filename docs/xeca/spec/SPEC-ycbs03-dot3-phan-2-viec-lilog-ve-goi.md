# Đặc tả – YCBS-03 đợt 3, Phần 2: việc Lilog chuyển về gói (C1, C2, C3, C4)

| Mục | Nội dung |
|---|---|
| Căn cứ | Quyết định của anh Toàn ngày 03–04/12/2026 (đợt 3, Phần 2, mục 10–12); báo cáo phát hành `BAO-CAO-PHAT-HANH-ycbs03-02-12-2026.md` mục 4C (C1–C4) |
| Kho mã | `dot-3/ycbs03` của `integ-XECA` (phiên bản gói **2.2.0**) và `xecakhovan` (chỉ việc 12 — nhận và hiện dấu "gói tính") |
| Nguyên tắc | Ba việc đều **sau thiết lập, mặc định tắt**; tắt cả ba thì dữ liệu gửi XECA, màn hình, bản in **giống hệt** bản 2.1.1 (có kiểm thử). Gói không ghi bảng của Lilog, không sửa mã Lilog: chỉ gọi hàm có sẵn. XECA Kho vận phát hành **trước** gói; XECA hiểu cả dữ liệu cũ và mới |
| C5, C6 | C5 thuộc Gói D (Phần 3). C6 bỏ |

## 1. Việc 10 (C1) — tự đóng phần đã nhập lại còn treo trên phiếu chuyển kho

**Hiện tượng.** Sau "Duyệt nhập lại" (Gói J) hoặc "Nhập lại phần chênh", hàng đã về kho tổng bằng phiếu nhập trả (`XECA-NL-<vận đơn>-<n>`), nhưng
phiếu chuyển kho vẫn giữ phần đó ở trạng thái "Đã xuất" (đang đi đường). Kho trung chuyển nhập kho (bước 12) phần thực nhận; phần đã nhập lại còn treo,
phiếu không hoàn tất, tổng tồn dư.

**Thiết lập mới** `integ.xeca.auto_close_returned` (mặc định `false`). Mô tả: "true = khi kho trung chuyển nhập kho xong, gói tự chốt phần đã nhập
lại kho tổng còn treo trên phiếu chuyển kho (hàm Chốt chênh lệch của Lilog), lý do ghi mã phiếu nhập trả".

**Khi nào chạy** (hàm `lib/close-returned.js` `closeReturned`, gọi được nhiều lần, lần sau không làm gì thêm):
- ngay sau khi gói xử lý xong sự kiện nhập kho trung chuyển (`stocked_in`, bước 12) — chạy dưới tài khoản dịch vụ;
- ngay sau "Duyệt nhập lại" / "Nhập lại phần chênh" nếu kho trung chuyển **đã** nhập kho xong — chạy dưới tài khoản thủ kho.

**Làm gì**, với đơn chặng 1, đã có phần nhập lại (`xeca_link.returned`), XECA đã nhập kho trung chuyển (`closed` / `completed` / `archived`):
1. Theo từng (dòng gốc, lô) có số nhập lại: tính số **còn "Đã xuất"** trên phiếu chuyển kho (đổi về đơn vị dòng gốc).
2. **Chỉ đóng khi số còn treo bằng đúng số đã nhập lại** (sai lệch ≤ 0,001). Còn treo **nhiều hơn** (có cả hàng mất thật) thì **không tự đóng** cặp
   đó — để người dùng "Chốt chênh lệch" tay (hao hụt thật), gửi chuông nêu rõ. Ít hơn hoặc không còn: bỏ qua.
3. Gọi `wh.inventory.close_shortage(phiếu chuyển kho, [các dòng còn treo của cặp đủ điều kiện], lý do)` — một lần cho cả phiếu. Lý do:
   "Đã nhập lại kho tổng — phiếu NK18 (XECA-NL-66-2)" (liệt kê mọi phiếu nhập trả của vận đơn, lấy theo tham chiếu `XECA-NL-<vận đơn>-`).
4. Ghi lịch sử vận đơn (hàm lịch sử của Lilog): "XECA: tự đóng phần đã nhập lại kho tổng trên phiếu chuyển kho" kèm dòng, số, phiếu nhập trả.
5. Lỗi (vd tài khoản dịch vụ thiếu quyền `wh_inv_close_shortage`): **không** làm hỏng việc nhập kho; ghi lịch sử, chuông cho người phụ trách kho nguồn,
   câu lỗi nêu cách xử lý (cấp quyền, hoặc bấm "Chốt chênh lệch" tay).

**Hạn chế đã biết (ghi vào hướng dẫn sử dụng và ghi chú phát hành):** lịch sử phiếu Lilog vẫn ghi "Chốt chênh lệch (hao hụt)" và báo cáo hao hụt của
Lilog vẫn có dòng này (mã Lilog, gói không sửa được); lý do ghi rõ mã phiếu nhập trả để phân biệt.

**Điều kiện cấu hình:** tài khoản dịch vụ (`integ.xeca.service_user`) cần thêm quyền `wh_inv_close_shortage` (lệnh dựng môi trường của gói đang đóng
băng nên quản trị Lilog cấp tay — ghi chú phát hành). Thiếu quyền: như bước 5.

**Tiêu chí nghiệm thu (kiểm thử đi đường thật trong gói, và chạy trên cặp bản thử riêng):**
- 10.1 Tắt: không gọi hàm chốt nào, không ghi lịch sử nào (như 2.1.1).
- 10.2 Bật, ví dụ VD67: đã xuất 2 bao, nhập lại 2 (NK18) → kho trung chuyển nhập 0 → phiếu chuyển kho không còn dòng "Đã xuất"; lý do có "NK18";
  lịch sử vận đơn có dòng tự đóng; tồn kho tổng và kho trung chuyển không đổi (chỉ đóng phần treo).
- 10.3 Bật, nhập lại 24 trên 72, kho trung chuyển nhập 48 → đóng đúng 24 còn treo.
- 10.4 Bật, còn treo nhiều hơn số đã nhập lại → không đóng cặp đó, có chuông; cặp khác đủ điều kiện vẫn đóng.
- 10.5 Bật, hàm Lilog báo lỗi quyền → nhập kho vẫn xong; lịch sử và chuông nêu lỗi; gọi lại sau khi cấp quyền thì đóng được.
- 10.6 Gọi lại nhiều lần (sự kiện nhập kho gửi lại) → không gọi hàm chốt lần hai.

## 2. Việc 11 (C2, C3) — gói lưu số kiện và mối nối dòng gốc lúc xuất kho, gửi XECA theo dòng gốc

**Hiện tượng.** C2: dòng 25 chai = 2,08 kiện xuất từ hai lô thì Lilog tách dòng, làm tròn từng dòng: 1,67 + 0,42 = 2,09. C3: sau khi kho trung chuyển
nhập kho, Lilog ghi `org_line_id` của dòng tách về chính nó — mất mối nối dòng tách → dòng gốc.

**Cột mới** (migration chỉ DDL) `xeca_link.ship_origins JSONB`: lúc "Xuất kho XECA" gói lưu, cho mỗi dòng gốc: số lượng, đơn vị cơ bản, **số kiện
của Lilog trước khi tách** (`qty_box`) và, sau khi xuất xong, **danh sách dòng tách** thuộc dòng gốc. Lưu luôn (dữ liệu nội bộ của gói, không gửi đi),
để bật thiết lập sau vẫn dùng được cho đơn đã xuất.

**Thiết lập mới** `integ.xeca.packs_by_origin` (mặc định `false`). Mô tả: "true = số kiện gửi XECA lúc báo xuất kho lấy theo dòng gốc gói lưu khi xuất
kho, chia cho các lô, tổng đúng bằng số Lilog của dòng gốc (không cộng lại từ dòng tách)".

**Khi bật:**
- Báo xuất kho (lần 1 và các lần sau): số kiện từng lô = số kiện dòng gốc × (số lô / số dòng gốc), làm tròn 2 chữ số, **lô cuối nhận phần còn lại**
  → tổng các lô = số dòng gốc. Dòng gốc không có số kiện → các lô để trống. Lô đã nhập lại một phần: như hiện nay (trống), trừ khi bật việc 12.
- Gom dòng tách theo danh sách gói đã lưu (không theo `org_line_id`), nên báo lại sau bước 12 vẫn đúng dòng gốc.
- Chi tiết đơn hàng trên màn "Vận đơn gửi XECA": số kiện dòng gốc lấy theo số đã lưu.

**Tắt:** báo xuất kho cộng `qty_box` các dòng đã xuất cùng lô như 2.1.1.

**Tiêu chí nghiệm thu:** 11.1 tắt → báo xuất kho giống hệt 2.1.1 (cùng tệp mẫu); 11.2 bật, ví dụ VD84 (25 chai 2,08 → lô 20 + lô 5) → 1,66 + 0,42 =
**2,08**; 11.3 bật, dòng gốc không có số kiện → trống, không lỗi; 11.4 bật, Lilog đổi `org_line_id` sau bước 12 (ví dụ VD85) → báo lại vẫn đúng dòng gốc;
11.5 xuất kho lưu `ship_origins` cả khi tắt; đơn xuất trước bản này (không có `ship_origins`) → dùng cách cũ.

## 3. Việc 12 (C4) — gói tính số kiện từ quy cách khi Lilog để trống, đánh dấu "gói tính"

**Hiện tượng.** Phiếu lập trước khi khai quy cách đóng gói có số kiện trống; lô đã nhập lại một phần không có số kiện. XECA hiện "Lilog chưa có số kiện".

**Mặc định giữ nguyên.** **Thiết lập mới** `integ.xeca.packs_from_packaging` (mặc định `false`). Mô tả: "true = dòng Lilog chưa có số kiện mà mặt hàng có
quy cách đóng gói thì gói tính = số lượng ÷ số đơn vị một thùng (2 chữ số), gửi XECA kèm dấu "gói tính"".

**Khi bật**, mọi chỗ gói gửi số kiện (tạo / sửa yêu cầu chặng 1, chặng 2; báo xuất kho, kể cả lô đã nhập lại một phần): dòng có `qty_box` trống và
`product.items_per_box > 0` → `qty_box = round(số lượng theo đơn vị cơ bản ÷ items_per_box, 2)` và thêm trường **`qty_box_source: "package"`**.
Dòng có số của Lilog không đổi (không gửi trường này). Mặt hàng không có quy cách: vẫn trống.

**Dữ liệu trao đổi:** trường mới không bắt buộc `qty_box_source` (`"lilog"` | `"package"`) trên dòng hàng → **gói 2.2.0** (minor, theo quy tắc phiên bản
của gói). **XECA Kho vận đợt 3 nhận trường này** (bản XECA phát hành trước gói; XECA cũ từ chối trường lạ nên **không bật** thiết lập khi XECA chưa lên).

**XECA Kho vận:** cột mới `kv_request_line.qty_box_source`; dòng "gói tính" hiện số kèm chữ **"(gói tính)"** ở chi tiết yêu cầu (web) và trả kèm
trong dữ liệu cho ứng dụng; tổng số kiện có dòng gói tính thì ghi "trong đó có số gói tính". Bản in: in số như dòng thường (không đổi mẫu in).

**Màn của gói:** chi tiết đơn hàng hiện "(gói tính)" cạnh số tính.

**Tiêu chí nghiệm thu:** 12.1 tắt → không có trường mới, số trống như 2.1.1; 12.2 bật, dòng trống có quy cách 12/thùng, 25 đơn vị → 2,08 kèm "gói tính",
XECA hiện "2,08 (gói tính)"; 12.3 bật, dòng Lilog đã có số → giữ số Lilog, không dấu; 12.4 bật, không quy cách → trống; 12.5 bật, lô nhập lại một phần
→ số còn lại tính từ quy cách, kèm dấu; 12.6 XECA nhận dữ liệu cũ (không có trường) như trước; tệp mẫu sự kiện dùng chung hai kho.

## 4. Chung

- Ba thiết lập độc lập. Mô tả dưới 200 ký tự (kiểm thử độ dài có sẵn).
- Kiểm thử chứng minh tắt cả ba = 2.1.1: so tệp mẫu báo xuất kho, tạo yêu cầu với bản 2.1.1.
- Ranh giới mô-đun: chỉ ghi `xeca_link`; gọi `wh.inventory.close_shortage`, `tp.order.history.write`, `sys.notification.write` của Lilog.
