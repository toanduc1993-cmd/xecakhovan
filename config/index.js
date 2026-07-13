// Chuẩn thời gian TOÀN HỆ THỐNG: GMT+7 (Asia/Ho_Chi_Minh) — đặt ở config (điểm nạp chung)
// để mọi entry (app.js, worker/services, script CLI nạp config) đều cùng múi giờ VN.
// app.js cũng đặt sớm hơn nữa (trước require core). ÉP CỨNG — không cho env override (server
// hay đặt sẵn TZ=UTC; VN không có DST nên cố định an toàn).
process.env.TZ = 'Asia/Ho_Chi_Minh';

let conf = {}
if (process.env.SA_CONFIG){
    conf = require('./' + process.env.SA_CONFIG);
}else{
    conf = require('./dev');
}
module.exports = conf;
