# Ghi chú phát hành — bản sửa "luồng đúng tròn" chặng 1

**Ngày soạn:** 22/12/2026 · **Trạng thái:** anh Toàn duyệt 22/12/2026; đã đẩy ba nhánh và gắn **nhãn thử**; **chưa triển khai**, chưa gắn nhãn chính thức.
**Người quyết định thiết kế:** anh Toàn (phụ trách sản phẩm XECA), chốt ngày 22/12/2026.
**Hạn:** lên chính thức **trước 31/12/2026**.

| Thành phần | Nhánh | Tách từ | **Nhãn thử (lấy nhãn này lên lab)** | Nhãn chính thức (chưa gắn) |
|---|---|---|---|---|
| XECA Kho vận (kho `xecakhovan`) | `sua-loi/ycbs03-luong-tron` | nhãn `ycbs03` | **`ycbs03.1-rc.1`** | `ycbs03.1` |
| Gói tích hợp Lilog (kho `integ-XECA`) | `sua-loi/2.1.2` | nhãn `v2.1.0` | **`v2.1.2-rc.1`** | `v2.1.2` |
| Ứng dụng tài xế (kho `App-drive`) | `sua-loi/1.1.2` | nhãn `v1.1.1` | **`v1.1.2-rc.1`** (1.1.2, số dựng 9) | `v1.1.2` |

Nhãn chính thức gắn trên đúng commit của nhãn thử sau khi lab thử đạt và anh Toàn duyệt.

Đặc tả đầy đủ: [SPEC-ycbs03-luong-tron-chang-1.md](SPEC-ycbs03-luong-tron-chang-1.md).

## 1. Vì sao có bản này

Sáng 22/12/2026 trên hệ thống chính thức có ba đơn chặng 1 kẹt ở bước 6 (tài xế XECA đã nhận việc nhưng không nhận hàng được):
KV1-261215-00038 (phiếu TRF.2612.3221), KV1-261215-00039 (TRF.2612.3222), KV1-261217-00043 (TRF.2612.3241). Khi thủ kho bấm "Xuất kho XECA",
XECA từ chối báo xuất kho với lỗi "Dòng phiếu ... không thuộc đơn", nên không có tờ khai và tài xế không đi tiếp được.

Nguyên nhân gốc (đã tái hiện trên bản thử, xem mục 6):

1. Kho tổng xuất phiếu bằng chức năng xuất kho thường của Lilog, chia nhiều đợt và nhiều lô. Mỗi đợt Lilog tách thêm dòng phiếu mới.
2. Lõi Lilog ghi "dòng gốc" của một dòng phiếu thành chính nó khi dòng đó được xuất hết hoặc nhận hết. Sau khi kho trung chuyển nhập tay
   phiếu trên Lilog, mọi dòng tách mất liên kết về dòng gốc.
3. Gói tích hợp 2.1.0 dựa vào liên kết đó để biết dòng tách thuộc dòng nào của đơn, nên gửi sang XECA mã của dòng tách. XECA không biết các
   mã này và từ chối cả lần báo.

Đây là hệ quả của vòng đời phiếu, không phải khác biệt giữa bản chính thức và bản thử: phiếu nào xuất nhiều đợt rồi nhận hết cũng gặp.

## 2. Thay đổi cho người dùng

**Quyết định 1 — tờ khai điện tử.** XECA tự cấp tờ khai ngay khi nhận báo xuất kho. Thủ kho không phải bấm "In tờ khai" thì tài xế mới đi
được; in giấy là tuỳ chọn, bản in dùng đúng tờ khai đã cấp. Bước 7 chỉ bắt buộc ảnh hàng, không còn bắt buộc ảnh tờ khai đã ký. Lilog báo
xuất kho lần sau (số liệu đổi) thì XECA huỷ tờ khai cũ và cấp tờ mới.

**Quyết định 2 — mọi lần nhập kho trung chuyển đi qua XECA (bước 12).** Phần chặn nhập tay trên Lilog **chưa làm được trong gói** (mục 7).
Phần đã làm: nếu phiếu đã được nhập tay trên Lilog trước, bước 12 của XECA vẫn thành công, Lilog **không nhập lần hai, tồn kho không đổi**;
số XECA khác số Lilog đã nhận thì ghi lịch sử vận đơn và báo người quản lý tích hợp.

**Quyết định 3 — kho tổng được xuất kho trước khi tài xế XECA nhận việc.** XECA nhận và giữ báo xuất kho từ lúc đơn ở "Đối tác đã xác nhận"
đến hết bước 6. Phiếu chặng 1 xuất đủ mọi dòng bằng bất kỳ cách nào (nút "Xuất kho XECA" hoặc chức năng xuất kho thường) thì Lilog tự báo
XECA; xuất một phần thì chưa báo. Nút "Xuất kho XECA" và "Gửi lại báo xuất kho" giữ nguyên.

**Sửa lỗi gốc.** Gói nhận diện dòng gốc theo danh sách dòng đã gửi trong yêu cầu, không còn dựa vào liên kết "dòng gốc" của lõi Lilog.
"Gửi lại báo xuất kho" lập lại lần báo từ các dòng hiện có của phiếu. Báo xuất kho kèm mã sản phẩm từng dòng; XECA gặp mã dòng lạ thì đối
chiếu theo mã sản phẩm, nhận và ghi cảnh báo cho Vận hành XECA thay vì từ chối.

## 3. Thứ tự triển khai

Bản `ycbs03` (XECA) và `v1.1.1` (ứng dụng) lên chính thức **trước**. Bản này lên **bản thử lab trước**, đạt rồi mới lên chính thức.

1. **XECA Kho vận** nhãn `ycbs03.1-rc.1` (chính thức: `ycbs03.1`). Không có migration, không có thiết lập mới.
2. **Gói integ-XECA** nhãn `v2.1.2-rc.1` (chính thức: `v2.1.2`) trên Lilog, **cùng đợt** với bước 1 (XECA trước, gói ngay sau):
   - chạy migration của gói (`npm run migrate up`): thêm cột `xeca_link.request_lines`. Chỉ thêm cột, chạy lại không lỗi. Chưa chạy thì các
     màn Vận chuyển → XECA hiện khung đỏ "Gói tích hợp XECA cài đặt chưa hoàn tất" và gói vẫn chạy bằng cách nhận diện dự phòng;
   - khởi động lại Lilog.
3. **Ứng dụng tài xế** nhãn `v1.1.2-rc.1` (chính thức: `v1.1.2`): phát hành sau, không gấp. Ứng dụng 1.1.0 và 1.1.1 vẫn dùng được với máy chủ mới (mục 5).

Nếu hai bước 1 và 2 lệch nhau vài giờ thì không hỏng dữ liệu:

- XECA mới + gói cũ: như hiện nay (phiếu tách dòng vẫn bị từ chối cho tới khi gói lên).
- Gói mới + XECA cũ: báo xuất kho tự gửi sớm bị XECA cũ từ chối (đang khoá tới bước 6); Lilog tự gửi lại khi tài xế nhận việc.

## 4. Thiết lập cần kiểm sau khi triển khai

| Thiết lập (Lilog) | Giá trị | Ghi chú |
|---|---|---|
| `integ.xeca.auto_ship_report` (mới) | `true` (mặc định) | Tự báo XECA khi phiếu chặng 1 xuất đủ. Đặt `false` để trở về chỉ báo khi bấm nút. **Khác thông lệ "mặc định tắt"** vì đây là phần sửa lỗi chính |
| `integ.xeca.require_driver_accepted` | `false` (mặc định) | **Kiểm giá trị trên chính thức.** Đang `true` thì nút "Xuất kho XECA" vẫn bị ẩn trước bước 6 — trái quyết định 3; đặt về `false` |

Lưu ý lúc gói khởi động lần đầu: trong vòng 5 phút gói soát một lượt và **tự báo XECA** mọi phiếu chặng 1 đã xuất đủ mà chưa có lần báo
nào (đơn đang từ "Đối tác đã xác nhận" tới "Tài xế XECA đã nhận việc"). Đây là hành vi mong muốn; nêu ra để vận hành không bất ngờ.

## 5. Ứng dụng tài xế

- **1.1.2:** bước 7 chỉ bắt buộc ảnh hàng; hiện "Tờ khai điện tử số …"; ô ảnh tờ khai đổi tên "Ảnh tờ khai (nếu có bản giấy)", không bắt
  buộc; chưa có tờ khai thì báo "Chưa có tờ khai điện tử — chờ kho tổng xuất kho trên Lilog".
- **1.1.0 và 1.1.1** (đang dùng): máy chủ mới nhận bình thường. Ứng dụng cũ vẫn tự đòi một ảnh ở ô **"Ảnh tờ khai đã ký"** trước khi cho
  bấm xác nhận — tài xế **chụp một ảnh bất kỳ của lô hàng vào ô đó** là đi tiếp được, không cần tờ khai giấy.

## 6. Xử lý ba đơn đang kẹt

Làm **sau khi** cả XECA và gói 2.1.2 đã lên chính thức và migration đã chạy. Ba đơn: KV1-261215-00038, KV1-261215-00039, KV1-261217-00043.

1. **Thủ kho kho tổng**, Lilog → Vận chuyển → XECA → Vận đơn gửi XECA: mở từng đơn, bấm **"Gửi lại báo xuất kho"**. Không xuất thêm, tồn
   kho không đổi. Sau ít giây cảnh báo đỏ "XECA chưa nhận báo xuất kho" mất.
2. **Vận hành XECA** kiểm trên web XECA: đơn có số đã xuất theo từng lô và mục "Tờ khai gửi hàng (điện tử)" có số tờ khai.
   Số đúng phải là: đơn 00038 — 0516B 200 (ba lô 19 + 108 + 73), hai mặt hàng còn lại 60 và 180; đơn 00039 — 0707B 160 (hai lô 149 + 11),
   mặt hàng còn lại 750; đơn 00043 — 0516B 120 (hai lô 104 + 16), hai mặt hàng còn lại 120 và 720.
3. **Khai bù bước 7 đến bước 12** theo đúng người đã làm thực tế (hàng đã về kho Sao Nghệ ngày 21/12):
   - bước 7, 8: tài xế XECA đã nhận việc — "Nhận hàng" (đủ số, một ảnh hàng), "Yêu cầu bàn giao" (không ở bến thì nhập lý do);
   - bước 9, 10, 11: tài xế Sao Nghệ — "Nhận bàn giao" (mã 6 số do tài xế XECA đọc), "Bắt đầu vận chuyển", "Đến kho" (nhập lý do nếu
     không ở kho);
   - bước 12: Vận hành Sao Nghệ trên web XECA — "Nhập kho", nhập đúng số thực nhận.
4. **Kiểm sau bước 12:** trên Lilog tồn kho Sao Nghệ **không đổi** (phiếu đã nhập tay ngày 21/12), lịch sử vận đơn có dòng "phiếu đã nhập
   kho trên Lilog từ trước — không nhập lại"; vận đơn chuyển "Hoàn thành". Trên XECA đơn đóng và có dòng cước nhập kho. Khối lượng tính cước
   kỳ vọng: đơn 00038 — 979,6 kg; đơn 00039 — 1.018 kg; đơn 00043 — theo khối lượng thực trên XECA.
5. Nếu số nhập ở bước 12 khác số Lilog đã nhận tay, người quản lý tích hợp nhận thông báo nêu từng mặt hàng, từng lô; hai bên đối chiếu,
   hệ thống không tự sửa tồn kho.

## 7. Việc phải lập trình trong Lilog (ngoài gói)

**Quyết định của anh Toàn (22/12/2026): bản này lên với phương án C; phương án A nhờ đội Lilog làm sau.**

**Chặn nhập tay phiếu chuyển kho đã gửi XECA (quyết định 2) chưa làm.** Lý do: lõi Lilog không có điểm móc trước khi nhập kho
(`wh.inventory.receive`), và quy tắc của gói cấm ghi đè hàm của module khác, cấm sửa lõi. Đề xuất để anh Toàn và đội Lilog chọn:

| Phương án | Ai làm | Nội dung |
|---|---|---|
| A (làm sau) | Đội Lilog | Thêm điểm móc trước khi nhập kho trong lõi (ví dụ phát sự kiện "sắp nhập phiếu" cho các gói đăng ký, gói nào từ chối thì dừng). Gói integ-XECA đăng ký: phiếu có vận đơn XECA chặng 1 chưa tới bước 12 thì từ chối kèm câu "Phiếu này nhập kho qua XECA (bước 12)" |
| B | Đội Lilog | Ẩn nút nhập kho trên màn phiếu chuyển kho khi phiếu có vận đơn XECA (chỉ chặn giao diện, gọi thẳng vẫn nhập được) |
| C (**bản này**) | — | Không chặn. Gói phát hiện phiếu đã nhập tay, bước 12 của XECA không nhập lại, lệch số thì báo. Đủ an toàn về tồn kho nhưng không ép được quy trình |

## 8. Kết quả kiểm thử (trên máy, 22/12/2026)

| Bộ kiểm thử | Kết quả |
|---|---|
| Gói 2.1.2 — toàn bộ | 308 ca: 306 đạt, 0 trượt, 2 bỏ qua có sẵn |
| Gói — tệp mới `test/test_luong_tron.js` (32 ca) chạy trên mã cũ | trên mã 2.1.0: trượt 24 / 26 ca đầu (đúng yêu cầu: kiểm thử mới phải trượt trên mã cũ); 5 ca "bảng liên kết chứa dòng tách" trượt trên mã trước khi sửa mục đó |
| XECA — kiểm thử đơn vị (trong bộ chứa) | 397 ca: 396 đạt, 0 trượt, 1 bỏ qua có sẵn |
| XECA — kiểm thử tích hợp trên cơ sở dữ liệu thử | 77 ca đạt, 0 trượt |
| Ứng dụng 1.1.2 | phân tích mã sạch, 68 ca đạt |
| Chạy trọn vòng trên bản thử cặp (XECA + Lilog lõi thật, cơ sở dữ liệu chép dùng một lần) | đạt — hai kịch bản dưới |
| Ứng dụng **1.1.1** (dựng từ nhãn `v1.1.1`) trên máy ảo Android với máy chủ mới | đạt — kịch bản 3 dưới |

Kịch bản 1 — tái hiện sự cố rồi sửa: trên **mã cũ** (XECA `ycbs03`, gói 2.1.0) xuất phiếu hai đợt, hai lô bằng chức năng thường, nhập tay
vào kho trung chuyển, bấm "Xuất kho XECA" → XECA từ chối đúng câu "Dòng phiếu ... không thuộc đơn". Đổi sang **mã mới**, bấm "Gửi lại báo
xuất kho" → XECA nhận, tự cấp tờ khai; đi bước 7 → 12 chỉ với ảnh hàng; Lilog không nhập lại, tồn kho từng dòng không đổi; có dòng cước.

Kịch bản 2 — xuất trước khi tài xế nhận việc: tạo yêu cầu mới, đối tác xác nhận; xuất một phần → chưa báo; xuất nốt → Lilog tự báo, XECA
nhận khi đơn mới ở "Đối tác đã xác nhận" và cấp tờ khai; đi tiếp bước 4 → 12; Lilog nhập kho đúng một lần, đúng số.

Kịch bản 3 — ứng dụng 1.1.1 với máy chủ mới (đơn KV1-261222-00335 trên bản thử cặp; kho tổng xuất hai đợt, hai lô trước khi tài xế nhận
việc): ứng dụng hiện "Tờ khai gửi hàng TK-… · Đã cấp" và số đã xuất từng lô dù không ai bấm in. Bước 7: chỉ có ảnh hàng thì **ứng dụng** báo
"Thiếu Ảnh tờ khai đã ký" (ứng dụng tự chặn, máy chủ không đòi); chụp thêm một ảnh vào ô đó thì xác nhận được, tờ khai sang "Đã bàn giao".
Bước 8, 9, 10, 11 trên ứng dụng và bước 12 trên web XECA đều đạt; Lilog nhập kho đúng một lần (7 + 5), vận đơn hoàn thành, có dòng cước.
Không có chỗ nào ứng dụng 1.1.1 chặn mà máy chủ không gỡ được. Ảnh màn hình: `_xem-thu/luong-tron-22-12/` (máy lập trình).

Ghi nhận thêm (có từ trước, không do bản này): sau bước 9 không lệch số, ứng dụng vẫn gợi ý "Chuyển sang <tài xế XECA> để Xác nhận biên bản
chênh lệch tại bến" vì máy chủ liệt kê thao tác đó theo trạng thái đơn chứ không theo việc có biên bản hay không. Không chặn gì; nên sửa ở đợt sau.

**Chưa kiểm được:** ứng dụng trên điện thoại thật (mới thử trên máy ảo). Khối lượng 979,6 kg và 1.018 kg trong kiểm thử dùng khối lượng đơn vị **giả định** khớp tổng; đơn 00043 dùng số giả định.

## 9. Kiểm thử cũ đã phải sửa

Sáu ca kiểm thử cũ của XECA khẳng định hành vi nay đã bỏ theo quyết định 1 và 3, nên được viết lại theo hành vi mới (không phải vì hỏng):
bước 7 đòi tờ khai đã in; bước 7 đòi ảnh tờ khai đã ký; nhắc "đã xuất kho 15 phút chưa in tờ khai"; ba ca tích hợp tương ứng. Kiểm thử cũ
của gói không sửa khẳng định nào (chỉ thêm một truy vấn giả).

## 10. Quay lui

- XECA: quay về nhãn `ycbs03`. Tờ khai đã tự cấp vẫn hợp lệ với mã cũ (cùng bảng, cùng dạng).
- Gói: quay về `v2.1.0`. Cột `xeca_link.request_lines` để lại không hại (mã cũ không đọc).
- Không có thay đổi dữ liệu nào phải hoàn tác.
