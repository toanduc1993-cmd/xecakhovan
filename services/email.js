const mailer = require('nodemailer');
const conf = require('../config').mailer;

const transporter = mailer.createTransport(conf);
const srv = {};
srv.SendPincode = function(to, card){
  return new Promise((resolve, reject) => {
    const opts = {
      from: conf.auth.user,
      to: to,
      subject: "IPPAY - Giao dịch mua mã thẻ Anpay",
      text: `Cảm ơn bạn đã sử dụng dịch vụ của chúng tôi. Đây là mã thẻ bạn đã mua: ORDER ${card.order} PIN ${card.pin} SERIAL: ${card.serial}`
    };
    transporter.sendMail(opts, (err, info) => {
      if (err) {
        reject(err);
      } else {
        resolve(true);
      }
    })
  })
}

module.exports = srv;