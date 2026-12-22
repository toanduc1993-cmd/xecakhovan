# Ghi chú phát hành — bản sửa "luồng đúng tròn" chặng 1

**Ngày soạn:** 22/12/2026 · **Trạng thái:** anh Toàn duyệt 22/12/2026; lab thử `rc.1` đạt bốn ca ngày 22/12 (mục 8a); đã gắn **nhãn thử `rc.2`**; lab lên `rc.2` và thử lại ca 2 đạt ngày 22/12 (mục 8b); **đã gắn nhãn chính thức `ycbs03.1` và `v2.1.2` ngày 22/12/2026** (anh Toàn duyệt); **chưa triển khai chính thức**. Ứng dụng giữ `v1.1.2-rc.1`, chưa phát hành, chưa gắn `v1.1.2`.
**Người quyết định thiết kế:** anh Toàn (phụ trách sản phẩm XECA), chốt ngày 22/12/2026.
**Hạn:** lên chính thức **trước 31/12/2026**.

| Thành phần | Nhánh | Tách từ | Nhãn thử (đã thử trên lab) | **Nhãn chính thức (lấy nhãn này lên chính thức)** |
|---|---|---|---|---|
| XECA Kho vận (kho `xecakhovan`) | `sua-loi/ycbs03-luong-tron` | nhãn `ycbs03` | **`ycbs03.1-rc.2`** (commit `301e7382`; `rc.1` đã thử lab 22/12) | **`ycbs03.1`** — đã gắn 22/12/2026, commit `46fa5161` |
| Gói tích hợp Lilog (kho `integ-XECA`) | `sua-loi/2.1.2` | nhãn `v2.1.0` | **`v2.1.2-rc.2`** (`rc.1` đã thử lab 22/12) | **`v2.1.2`** — đã gắn 22/12/2026, commit `1c57901` |
| Ứng dụng tài xế (kho `App-drive`) | `sua-loi/1.1.2` | nhãn `v1.1.1` | **`v1.1.2-rc.1`** (1.1.2, số dựng 9) | `v1.1.2` — chưa gắn |

Vị trí nhãn chính thức (anh Toàn chốt và duyệt gắn 22/12/2026): **`ycbs03.1` trên đầu nhánh `sua-loi/ycbs03-luong-tron`** — cùng mã với `ycbs03.1-rc.2` (commit `301e7382`), chỉ thêm các commit tài liệu sau đó; **`v2.1.2` trên đúng commit của `v2.1.2-rc.2` (`1c57901`)**; `v1.1.2` trên đúng commit của `v1.1.2-rc.1`.

**`rc.2` khác `rc.1`:** (1) theo nhận xét của anh Quân, ba chỗ bắt lỗi rồi bỏ qua im lặng nay ghi nhật ký mức lỗi — gói lúc ghi
`xeca_link.request_lines` và lúc gửi thông báo cảnh báo báo xuất kho (kèm mã vận đơn, mã yêu cầu XECA); XECA lúc không hoàn về được điểm
lưu sau khi cấp tờ khai lỗi (kèm mã yêu cầu, mã đơn). (2) Riêng gói: chữ trên màn "Vận đơn gửi XECA" — dòng nhắc dưới nút "Xuất kho XECA"
ghi "Xuất được từ khi đối tác xác nhận. Xuất bằng chức năng xuất kho thường thì hệ thống tự báo XECA khi phiếu xuất đủ."; phiếu đã xuất một
phần bằng chức năng thường ghi "Đã xuất một phần (x/y dòng) — xuất đủ thì tự báo XECA" thay cho "Chưa xuất". Không đổi hành vi nào khác,
không có migration mới. Tài liệu này được cập nhật sau commit của nhãn `ycbs03.1-rc.2` (nhãn nằm trên commit mã, tài liệu nằm trên nhánh).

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

### Việc ghi nhận cho ứng dụng 1.1.2 / đợt sau (thấy khi thử lab 22/12 với ứng dụng 1.1.1; không chặn bản này)

1. Màn chi tiết đơn **không tự tải lại** sau khi kho báo xuất: màn đang mở vẫn ghi "Chưa có tờ khai — chờ thủ kho in trên Lilog" và một dòng
   số yêu cầu; phải ra danh sách kéo tải lại mới thấy tờ khai và số theo lô.
2. Gợi ý "Chuyển sang <tài xế XECA> để **Xác nhận biên bản chênh lệch** tại bến" hiện cả khi không có chênh lệch (máy chủ liệt kê thao tác
   theo trạng thái đơn, không theo việc có biên bản hay không).
3. **Dải nhắc việc** cuối màn hình che nút chụp ảnh và ô mã bàn giao (phải cuộn mới chạm được), và vẫn nhắc việc của một đơn đã qua bước đó.
4. Tin **"tài xế XECA nhận việc"** không về Lilog khi thiết lập `xeca-khovan.lilog.driver_events` tắt (mặc định tắt): vận đơn trên Lilog
   vẫn ghi "đã xác nhận", ô giờ tài xế nhận việc trống. Với bản này không ảnh hưởng luồng (báo xuất kho không còn chờ tài xế nhận việc);
   cần quyết định bật thiết lập hay bỏ dòng hiển thị đó.

## 6. Xử lý ba đơn đang kẹt

> **Lưu ý: gói KHÔNG tự gửi báo xuất kho cho ba đơn này.** Việc tự gửi chỉ áp dụng cho phiếu **chưa có lần báo nào**; ba đơn kẹt đã có một
> lần báo (sai, bị XECA từ chối) được lưu trên vận đơn, nên sau khi lên bản mới **thủ kho phải bấm "Gửi lại báo xuất kho"** cho từng đơn.
> **Làm một đơn trước** (đề nghị KV1-261215-00038): bấm gửi lại, kiểm trên web XECA thấy đúng số theo từng lô như bước 2 dưới đây và có số
> tờ khai điện tử, **rồi mới làm hai đơn còn lại**. Số sai thì dừng, không bấm tiếp, báo đội kỹ thuật.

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

## 8a. Kết quả thử trên lab (22/12/2026)

Lab chạy XECA `ycbs03.1-rc.1`, gói `v2.1.2-rc.1`, migration đã chạy; ứng dụng tài xế **1.1.1 (số dựng 8)** trên máy ảo Android; mặt hàng
STB3 hai lô (2433, 3803); kho trung chuyển Xeca Sao Nghệ. Thiết lập lab: `auto_ship_report` bật, `require_driver_accepted` tắt.

| Ca | Mã đơn (vận đơn / phiếu) | Kết quả | Điều đã thấy |
|---|---|---|---|
| 1 — tái hiện sự cố | KV1-261222-00051 (TO.2612.0082 / TRF.2612.0028), 5 chai | Đạt | Xuất kho thường hai đợt (lô 3803: 3, lô 2433: 2), nhập tay vào kho trung chuyển, rồi đối tác xác nhận: gói tự gửi báo xuất kho cùng giây, XECA nhận, cấp tờ khai điện tử TK-KV1-261222-00051, đúng lô 2433: 2 và lô 3803: 3. Ứng dụng 1.1.1 đi bước 7 → 11; bước 12 trên web. Lilog không nhập lại: tồn kho trung chuyển trước 7, sau 7. Dòng cước 6 kg |
| 2 — xuất trước khi tài xế nhận việc | KV1-261222-00052 (TO.2612.0083 / TRF.2612.0029), 4 chai | Đạt | Xuất 1 / 4: sau 45 giây chưa có báo. Xuất nốt 3: 2 giây sau có lần báo 1, XECA nhận khi đơn còn "Sao Nghệ đã xác nhận", cấp tờ khai. Đi bước 4 → 12; Lilog nhập đúng một lần, tồn 7 → 11. Dòng cước 4,8 kg |
| 3 — luồng chuẩn, nhiều lô | KV1-261222-00053 (TO.2612.0084 / TRF.2612.0030), 433 chai | Đạt | Tài xế XECA nhận việc rồi bấm "Xuất kho XECA": lô 2433: 431, lô 3803: 2 (phiếu tách dòng). Bước 7 → 12: nhập đủ cả hai lô (tồn 11 → 444), không báo thiếu. Dòng cước 519,6 kg |
| 4 — tờ khai không in | cả ba đơn | Đạt | Ca 1, ca 2 không in lần nào vẫn đi hết bước 7 → 12. Ca 3 bấm "In tờ khai" một lần: số tờ khai vẫn TK-KV1-261222-00053, lần sửa 0 |

Cả ba phiếu "Hoàn thành", ba vận đơn "Đã nhập kho Sao Nghệ", không có lỗi, không ghi thiếu hàng. Ứng dụng 1.1.1 không bị chặn ở bước nào
(bước 7 chụp một ảnh vào ô "Ảnh tờ khai đã ký").

Chưa làm đúng đề bài: ca 1 không bấm "Gửi lại báo xuất kho" vì hàng vận đơn không hiện nút (nút chỉ hiện khi XECA chưa nhận lần báo) — lần
báo do hệ thống tự gửi. Đường "Gửi lại báo xuất kho" đã thử trên bản thử cặp (kịch bản 1, mục 8), chưa thử trên lab.

Ghi nhận trên lab, không tính lỗi mới: nút "Chốt chênh lệch" hiện trên đơn vừa xác nhận và đơn đã nhập kho; "Xuất kho XECA" hỏi lại bằng hộp
thoại của trình duyệt (cả hai thuộc nhóm sửa lỗi lab 03/12 của 2.1.1, không có trong 2.1.2). Dòng nhắc "Bấm khi tài xế XECA đã nhận việc" và
chữ "Chưa xuất" trên phiếu xuất một phần: đã sửa ở `v2.1.2-rc.2`. Các điểm của ứng dụng: xem mục 5.

Kiểm thử trên máy với `rc.2`: gói 319 ca — 317 đạt, 0 trượt, 2 bỏ qua có sẵn; XECA đơn vị 398 ca — 397 đạt,
0 trượt, 1 bỏ qua có sẵn; XECA tích hợp chạy tuần tự 77 ca đạt (chạy song song thì nhóm đối soát tháng lúc đạt lúc trượt do dùng chung cơ sở
dữ liệu thử — chưa truy nguyên nhân, không liên quan phần sửa).

## 8b. Thử lại ca 2 trên lab với `rc.2` (22/12/2026, buổi chiều)

Lab chạy XECA `ycbs03.1-rc.2`, gói `v2.1.2-rc.2`; ứng dụng 1.1.1 (số dựng 8) trên máy ảo. Đơn mới **KV1-261222-00054** (TO.2612.0085 /
TRF.2612.0031, 4 chai STB3, 4,8 kg). **Đạt.**

| Bước | Điều đã thấy |
|---|---|
| Đối tác xác nhận, xuất kho thường 1 / 4 chai | Màn "Vận đơn gửi XECA": cột "Xuất kho" ghi "Đã xuất một phần (1/2 dòng) — xuất đủ thì tự báo XECA"; dưới nút "Xuất kho XECA" ghi "Xuất được từ khi đối tác xác nhận. Xuất bằng chức năng xuất kho thường thì hệ thống tự báo XECA khi phiếu xuất đủ." XECA chưa có báo, chưa có tờ khai |
| Xuất kho thường nốt 3 chai | 2 giây sau Lilog có lần báo 1 (lô 3803: 4); XECA nhận khi đơn còn "Sao Nghệ đã xác nhận", cấp tờ khai điện tử TK-KV1-261222-00054; cột "Xuất kho" chuyển "Đã xuất (lần 1)" |
| Bước 4 → 11 (ứng dụng 1.1.1; bước 5 trên web) | Không bị chặn; không in tờ khai lần nào; bước 7 một ảnh hàng và một ảnh vào ô "Ảnh tờ khai đã ký" |
| Bước 12 trên web XECA | Đơn "Đã nhập kho Sao Nghệ"; Lilog nhập đúng một lần (tồn kho trung chuyển 444 → 448), phiếu "Hoàn thành", không lỗi, không ghi thiếu; dòng cước 4,8 kg |

Chưa xem trên lab (mới qua kiểm thử trên máy): chữ hiển thị khi `integ.xeca.auto_ship_report` tắt; trạng thái "Đã xuất đủ (x/y dòng) — đang chờ
tự báo XECA" (lần báo tới sau 2 giây nên không kịp thấy); các dòng nhật ký lỗi mới của `rc.2` (chỉ ghi khi có lỗi, không đọc nhật ký máy chủ lab).
Ba ca còn lại (1, 3, 4) thử trên `rc.1`, không thử lại trên `rc.2`. Nhật ký và ảnh: `_xem-thu/luong-tron-lab-22-12-rc2/` (máy lập trình).

## 9. Kiểm thử cũ đã phải sửa

Sáu ca kiểm thử cũ của XECA khẳng định hành vi nay đã bỏ theo quyết định 1 và 3, nên được viết lại theo hành vi mới (không phải vì hỏng):
bước 7 đòi tờ khai đã in; bước 7 đòi ảnh tờ khai đã ký; nhắc "đã xuất kho 15 phút chưa in tờ khai"; ba ca tích hợp tương ứng. Kiểm thử cũ
của gói không sửa khẳng định nào (chỉ thêm một truy vấn giả).

## 10. Quay lui

- XECA: quay về nhãn `ycbs03`. Tờ khai đã tự cấp vẫn hợp lệ với mã cũ (cùng bảng, cùng dạng).
- Gói: quay về `v2.1.0`. Cột `xeca_link.request_lines` để lại không hại (mã cũ không đọc).
- Không có thay đổi dữ liệu nào phải hoàn tác.
