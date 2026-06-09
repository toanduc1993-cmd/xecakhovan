/**
 * Phân quyền module "Quản lý đi tuyến" (route).
 *
 * ID mỗi quyền phải duy nhất trong toàn hệ thống nên được prefix bằng `rt_`.
 * `text` dùng để hiển thị trong bảng phân quyền. Các constant được tham chiếu
 * trong models/* qua `permissions()` để map method → quyền yêu cầu.
 */
const arr = {
    VIEW:    { text: 'Truy cập Quản lý đi tuyến',                id: 'rt_view' },
    MANAGE:  { text: 'Quản trị tuyến',                        id: 'rt_manage' },
    APPROVE: { text: 'Duyệt (KH mới/ngoại tuyến/khảo sát)',   id: 'rt_approve' },
    MONITOR: { text: 'Giám sát real-time (App + Web)',        id: 'rt_monitor' },
    MOBILE:  { text: 'App đi tuyến — CVKD (đi tuyến, viếng thăm, chấm công, đơn hàng)', id: 'rt_mobile' },
};

module.exports = arr;
