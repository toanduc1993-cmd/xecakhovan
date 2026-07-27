// Chuẩn thời gian TOÀN HỆ THỐNG: GMT+7 (Asia/Ho_Chi_Minh) — đặt TRƯỚC mọi require để
// moment()/new Date()/startOf('day') tính ranh giới ngày theo giờ VN dù server chạy UTC.
// (Trước đây startOf('day') trên server UTC = 07:00 sáng VN → check-in/đơn trước 7h rơi sai ngày.)
// ÉP CỨNG (không cho env override): server hay đặt sẵn TZ=UTC → nếu tôn trọng env thì bug còn nguyên.
// VN không có DST nên cố định an toàn. Cần đổi → sửa tại đây (chủ đích, có review).
process.env.TZ = 'Asia/Ho_Chi_Minh';

const path = require('path');
const core = require('template-core');
let app = new core.app(path.resolve('./config/index'));
core.current_app = app;
app.start();
