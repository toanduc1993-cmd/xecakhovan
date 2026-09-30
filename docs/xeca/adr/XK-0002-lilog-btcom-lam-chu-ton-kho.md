# ADR XK-0002 — Lilog BTCOM làm chủ tồn kho; XECA là hệ thống thực thi

- **Trạng thái:** Proposed (quyết định nghiệp vụ đã chốt 28/09/2026; chờ Arch Lead duyệt ADR)
- **Ngày:** 2026-09-28
- **Người duyệt:** Arch Lead, Chairman (Hard rule 9 — chủ sở hữu thực thể)

## Bối cảnh

Hàng của BTCOM đi hai chặng: kho tổng Hà Nội → Kho Sao Nghệ (Nghệ An) → bưu điện huyện (VNPOST). BTCOM lập phiếu xuất cho cả hai chặng trên Lilog BTCOM, nên Lilog BTCOM cần biết tồn tại Kho Sao Nghệ. Nếu XECA cũng giữ sổ tồn thì sẽ có hai sổ cho cùng một thực thể.

## Quyết định

1. **Lilog BTCOM là chủ duy nhất** (owner platform) của các thực thể sau:
   - phiếu kho (`wh.inventory`) của cả hai chặng;
   - tồn kho, lô, hạn dùng tại Kho Sao Nghệ;
   - danh mục sản phẩm;
   - đơn bán hàng bưu điện.
2. **XECA Kho vận là hệ thống thực thi** vận chuyển và bàn giao. XECA **không có sổ tồn**, và **không được tạo, sửa, huỷ phiếu kho hay dòng hàng**. XECA chỉ được:
   - chuyển trạng thái yêu cầu vận chuyển theo luồng 20 bước;
   - ghi số thực tế (nhận, nhập, xuất, giao) theo dòng, kèm lý do và ảnh;
   - ghi lô, hạn dùng, ngày sản xuất khi nhập Kho Sao Nghệ (b12). Đây là dữ liệu đọc từ hàng thật, không phải lựa chọn;
   - gửi **đề xuất** cho BTCOM duyệt: đổi lô, báo thiếu, đóng chênh lệch.
3. **BTCOM chọn lô** cho chặng 2:
   - Lilog gợi ý FEFO; người lập có thể sửa và giữ lô (`hold` + `_allocated`).
   - Yêu cầu gửi sang XECA đã kèm lô. Sao Nghệ soạn đúng lô.
   - Nếu lệch, Sao Nghệ gửi đề xuất đổi lô; BTCOM `release` rồi `hold` lại trên Lilog và gửi bản cập nhật.
4. **Mọi dữ liệu kho XECA hiển thị** (danh mục dòng hàng, lô được chỉ định, tồn Kho SN) đều là **bản sao chỉ đọc** nhận từ Lilog BTCOM. Không dùng để quyết định nghiệp vụ.
5. Ghi nhận **thời điểm** trên Lilog BTCOM:

   | Bước XECA | Tác động trên Lilog BTCOM |
   |---|---|
   | b7 — tài xế XECA nhận hàng tại kho tổng (có thủ kho BTCOM xác nhận) | `ship()` phiếu chuyển kho theo số thực nhận ⇒ hàng đi đường |
   | b12 — nhập Kho SN | `receive()` phiếu chuyển kho, tạo lô theo lô/hạn dùng XECA ghi |
   | b17 — xuất Kho SN | `ship()` phiếu xuất đúng lô đã giữ |
   | b18 ngoại lệ — trả về kho | phiếu nhập trả |

## Phương án bị loại

- **(B) XECA làm chủ tồn vật lý, Lilog phản chiếu.** Bị loại vì:
  - hai sổ tồn cần đối soát hai chiều và dễ xung đột;
  - phải dựng lại logic kho (FEFO, lô) trong XECA;
  - trái Hard rule 9 vì hàng và phiếu xuất đều của BTCOM.
- **(C) Sao Nghệ tự chọn lô khi soạn, báo lô thực xuất về Lilog.** Bị loại vì BTCOM mất kiểm soát FEFO và hàng cận hạn.

## Hệ quả

- Lilog BTCOM phải bổ sung (repo Lilog, phối hợp đội Lilog):
  - provider vận chuyển XECA (đẩy yêu cầu);
  - endpoint nhận trạng thái;
  - thao tác đóng chênh lệch;
  - duyệt đề xuất đổi lô.
- Khi Lilog BTCOM gián đoạn, XECA vẫn ghi nhận thao tác. Sự kiện nằm trong outbox và gửi lại, nên chỉ trễ chứ không mất (XK-0003).
- Cần đối soát hằng ngày trạng thái yêu cầu XECA ↔ phiếu kho Lilog để phát hiện sự kiện gửi lỗi. Không có đối soát hai sổ tồn.
- Thêm một vòng duyệt khi lô thực tế lệch sổ. Đặt SLA duyệt cho BTCOM và cảnh báo XECA khi quá hạn.
- FEFO của Lilog đang chạy theo vị trí (`loc_from`). Cần chạy trên toàn Kho SN, hoặc quy ước Kho SN có 1 vị trí.
