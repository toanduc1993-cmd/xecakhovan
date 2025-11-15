const core = require('template-core');
const {DATATYPES, Model} = core.models;

const auth = require('../auth');
const required = true;
const { VOUCHER_STATUSES } = require('./const');

const ejs = require('ejs');
const moment = require('moment');
const numeral = require('numeral');

const ejs_options = {
    escape: function (markup) {
        //bo dau tieng viet
        if (!markup) return "";
        if (typeof markup == 'string'){
            return markup.normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/đ/g, 'd').replace(/Đ/g, 'D');
        }
        return markup.toString();
    }
}

const helpers = {
    format_date(date, fmt="DD/MM/YYYY"){
        let m = moment(date);
        if (m.isValid()){
            return m.format(fmt)
        }
        return date;
    },
    format_number(n, fmt="0,0"){
        return numeral(n).format(fmt);
    },
}


class TurnstileValidator {
  constructor(secretKey, timeout = 10000) {
    this.secretKey = secretKey;
    this.timeout = timeout;
  }

  async validate(token, remoteip, options = {}) {
    // Input validation
    if (!token || typeof token !== "string") {
      return { success: false, error: "Invalid token format" };
    }

    if (token.length > 2048) {
      return { success: false, error: "Token too long" };
    }

    // Prepare request
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), this.timeout);

    try {
      const formData = new FormData();
      formData.append("secret", this.secretKey);
      formData.append("response", token);

      if (remoteip) {
        formData.append("remoteip", remoteip);
      }

      if (options.idempotencyKey) {
        formData.append("idempotency_key", options.idempotencyKey);
      }

      const response = await fetch(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        {
          method: "POST",
          body: formData,
          signal: controller.signal,
        },
      );
      const result = await response.json();

      // Additional validation
      if (result.success) {
        if (
          options.expectedAction &&
          result.action !== options.expectedAction
        ) {
          return {
            success: false,
            error: "Action mismatch",
            expected: options.expectedAction,
            received: result.action,
          };
        }

        if (
          options.expectedHostname &&
          result.hostname !== options.expectedHostname
        ) {
          return {
            success: false,
            error: "Hostname mismatch",
            expected: options.expectedHostname,
            received: result.hostname,
          };
        }
      }else{
        console.log(result);
      }

      return result;
    } catch (error) {
      if (error.name === "AbortError") {
        return { success: false, error: "Validation timeout" };
      }
      console.error("Turnstile validation error:", error);
      return { success: false, error: "Internal error" };
    } finally {
      clearTimeout(timeoutId);
    }
  }
}

const {hotp} = require('otplib');
const crypto = require('crypto');

class CbgRegister extends Model {
    constructor(db){
        super("cbg_register", {
            id: {pk: true, datatype: DATATYPES.SERIAL, label: "ID"},
            name: {datatype: DATATYPES.TEXT, required, label: "Họ và Tên"},
            province: {datatype: DATATYPES.INTEGER, required, label: "Tỉnh/Thành phố", relationship: {model: 'res.address.entity'}},
            ward: {datatype: DATATYPES.INTEGER, required, label: "Xã/Phường", relationship: {model: 'res.address.entity'}},
            mobile: {datatype: DATATYPES.TEXT, required, label: "Số điện thoại"},
            mobile_verified: {datatype: DATATYPES.BOOLEAN, required, label: 'Đã xác thực', default: false},
            order_quantity: {datatype: DATATYPES.INTEGER, required, label: 'Số lượng mua'},
            pos: {datatype: DATATYPES.INTEGER, label: "Điểm bán", relationship: {model: 'cbg.pos'}},
            voucher: {datatype: DATATYPES.INTEGER, required, label: "Mã dự thưởng", relationship: {model: 'cbg.voucher'}},
            combo: {datatype: DATATYPES.STRING, label: 'Đăng ký combo'},
            otp_send_count: {datatype: DATATYPES.INTEGER, required, label: "OTP count", default: 0},
            otp_attempt: {datatype: DATATYPES.INTEGER, required, label: "OTP attempt", default: 0},
            user_agent: {datatype: DATATYPES.TEXT, label: "User agent"},
            ip_address: {datatype: DATATYPES.STRING, label: "IP address"},
        }, db);

        this.cipher_alg = "aes256";
        const hash = crypto.createHash('sha256');
        hash.update("cbg"+db.app.config.security.secret);
        Object.defineProperty(this, "secret", {
            writable: false,
            enumerable: false,
            value: hash.digest().subarray(0, 20).toString('hex')
        });
    }

    permissions(){
        return {
            write: auth.CREATE_ORDER,
            read: auth.VIEW,
            register: true,
            submit_otp: true,
            resend_otp: true,
        }
    }
    async _send_otp(id, entry, count){
        try {
            await this.write({id, otp_send_count: count});
            entry.otp = hotp.generate(this.secret, id);
            const Setting = this.db.getModel('res.setting');
            const sms_provider = await Setting.readStr('cbg.sms.provider');
            const sms_template = await Setting.readStr('cbg.sms.template');
            
            let content = ejs.render(sms_template, Object.assign(entry, helpers), ejs_options);
            const ServiceProvider = this.db.getModel('sys.service.provider');
            const provider = await ServiceProvider.get_provider(sms_provider);
            if (provider) {
                let result = await provider.send_sms({
                    phone: entry.mobile,
                    message: content,
                    template_data: entry
                });
                if (result.error){
                    return false;
                }else{
                    return true;
                }
            }else{
                this.log.error("No provider to send otp");
            }
            return false;    
        } catch (error) {
            this.log.error({
                detail: error.message,
                stack: error.stack,
            }, 'Send OTP failed');
            return false;
        }
    }
    async resend_otp(params){
        if (!params.id){
            throw new Error("Invalid request");
        }
        try {
            const reg = await this.findById(params.id);    
            if (reg.mobile_verified){
                return false;
            }
            if (reg.otp_send_count >= 3){
                this.log.info("Đã gửi OTP 3 lần");
                return false;
            }
            if (reg.otp_send_count <= 0){
                reg.otp_send_count = 1;
            }
            const send_otp_time = moment(reg.updated_at).add(60 * reg.otp_send_count, 'seconds').isBefore(moment());
            if (!send_otp_time){
                this.log.info("Chưa đến thời gian gửi lại OTP");
                return false;
            }
            let otp_sent = await this._send_otp(params.id, reg, reg.otp_send_count + 1);
            if (!otp_sent){
                return false;
            }
            return {
                resend_otp_ts: moment().add(60 * (reg.otp_send_count + 1), 'seconds').unix()
            };
        } catch (error) {
            this.log.error({msg: error.message, stack: error.stack}, 'Cannot send otp');
            throw new Error('Có lỗi khi gửi OTP, vui lòng thử lại.');
        }
    }
    async submit_otp(params) {
        if (!params.id || !params.otp){
            throw new Error("Invalid request");
        }
        try {
            const reg = await this.findById(params.id);    
            if (reg.mobile_verified){
                return false;
            }
            if (reg.otp_attempt > 6){
                return false;
            }
            if (!reg.otp_attempt){
                reg.otp_attempt = 0;
            }
            //đã quá lâu, không xác thực nữa.
            if (moment(reg.updated_at).add(15, 'minutes').isBefore(moment())){
                this.log.error("Hết hạn xác thực");
                return false;
            }

            if (!hotp.check(params.otp, this.secret, reg.id)){
                await this.write({
                    id: params.id,
                    otp_attempt: reg.otp_attempt + 1,
                });
                this.log.info("OTP Không đúng");
                return false;
            }

            await this.write({
                id: params.id,
                mobile_verified: true,
                otp_attempt: reg.otp_attempt + 1,
            });

            //Đánh dấu voucher đã sử dụng. mặc dù không có tác dụng gì.
            const Voucher = this.db.getModel('cbg.voucher');
            await Voucher.write({
                id: reg.voucher,
                status: VOUCHER_STATUSES.USED
            });

            return true;
        } catch (error) {
            this.log.error({stack: error.stack}, error.message);
            throw new Error('Có lỗi khi xác thực, vui lòng thử lại.');
        }
    }
    async register(data, opts, extra={}){
        if (!data || !data.token){
            this.log.error(data, 'no token');
            throw new Error('Invalid data');
        }
        if (!(data.name && 
            data.voucher_code &&
            data.province && 
            data.ward && 
            data.mobile && 
            data.order_quantity)){
                this.log.error(data, 'Invalid data');
                throw new Error('Invalid data');
        }
        const Setting = this.db.getModel('res.setting');
        const ttkey = await Setting.readStr('cbg.turnstile.secretkey', '');
        if (!ttkey){
            throw new Error('Error. Please configure turnstile');
        }
        const validator = new TurnstileValidator(ttkey);
        const result = await validator.validate(data.token, null, {});
        if (result.success) {
            //ok
            //1. Kiem tra so dien thoai
            data.mobile = data.mobile.replace(/[^0-9+]/g, '');
            const Voucher = this.db.getModel('cbg.voucher');
            const voucher = await Voucher.first([['code', '=', data.voucher_code]]);

            const register = await this.first([
                ['mobile', '=', data.mobile],
                ['voucher', '=', voucher.id],
                ['mobile_verified', '=', true]
            ]);
            if (register){
                throw new Error('Đã đăng ký thành công');
            }
            //Cho phép 1 mã đăng ký nhiều lần. code này không tác dụng.
            // if (!voucher || voucher.status != VOUCHER_STATUSES.ACTIVE){
            //     throw new Error('Mã dự thưởng không hợp lệ');
            // }

            const _client = await this.pool.connect();
            try {
                _client.query('BEGIN');
                let reg = await this.write({
                    name: data.name,
                    province: data.province, 
                    ward: data.ward,
                    mobile: data.mobile,
                    mobile_verified: false,
                    order_quantity: data.order_quantity,
                    pos: data.pos,
                    voucher: voucher.id,
                    combo: data.combo,
                    otp_send_count: 0,
                    otp_attempt: 0,
                    user_agent: extra.userAgent,
                    ip_address: extra.ip,
                }, {_client});
                await _client.query('COMMIT');
                data.id = reg.id;
                reg.otp_sent = await this._send_otp(reg.id, data, 1);
                reg.resend_otp_ts = moment().add(60, 'seconds').unix();
                return reg;
            } catch (error) {
                _client.query('ROLLBACK');
                this.log.error({stack: error.stack, msg: error.message}, 'Register failed');
                throw new Error('Có lỗi khi đăng ký, vui lòng thử lại');                
            } finally {
                _client.release();
            }
        } else {
            throw new Error("Human validation failed: " + result.error);
        }
    }
}

module.exports = CbgRegister;