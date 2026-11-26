const BaseProvider = require('./base');

/**
 * Đơn vị vận chuyển XECA Kho vận. Vận đơn có carrier dùng provider này sẽ được module integ-xeca
 * tự đẩy sang XECA khi chuyển READY; các bước lấy hàng/giao hàng do XECA thao tác và báo về
 * qua sự kiện (không thao tác pick/deliver tay trên Lilog).
 */
class Xeca extends BaseProvider{
    config(){
        return Object.assign({
            pick_disable: true,
            integration: 'integ-xeca',
        }, this.opts);
    }
}

module.exports = Xeca;
