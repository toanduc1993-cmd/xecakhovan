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

const root = {
    listen: async function (db) {
        async function on_tporder_status_changed(data) {
            // SMS/ZNS chỉ gửi cho vận đơn của đơn bán -> không có module sale thì không có gì để gửi.
            if (data.meta.changed.includes('status') && db.hasModel('sale.order')) {
                try {
                    const TpOrder = db.getModel('tp.order', { user: { admin: true } });
                    const SaleOrder = db.getModel('sale.order', { user: { admin: true } });
                    const Noti = db.getModel('tp.notification');
                    const Carrier = db.getModel('tp.carrier');

                    const order = (await TpOrder.read([['id', '=', data.id]], {
                        includes: ['pickup', 'drop_point', 'carrier'],
                        fields: ['tp_order.*', 'pickup.line1', 'pickup.province', 'pickup.district', 'pickup.ward',
                            'drop_point.line1', 'drop_point.province', 'drop_point.district', 'drop_point.ward',
                            'carrier.name',
                        ]
                    }))[0];

                    //Chỉ gửi tin nhắn với các đơn bán
                    let so = await SaleOrder.first([['code', '=', order.reference]]);
                    if (!so || so.owner != order.owner){
                        return;
                    }
                    if (!order.receiver_phone){
                        return;
                    }
                    if (order.carrier) {
                        const carrier = await Carrier.findById(order.carrier);
                        if (carrier &&
                            carrier.config &&
                            Array.isArray(carrier.config.no_notification) &&
                            carrier.config.no_notification.includes(order.status)) {
                            return;
                        }
                    }
                    let noti = await Noti.find_config(order);
                    if (noti) {
                        await db.createJob('tp-notify', {
                            id: data.id,
                            provider: noti.provider,
                            phone: order.receiver_phone.replace(/[^0-9]/g, ''),
                            message: ejs.render(noti.template, Object.assign({}, order, helpers), ejs_options),
                        }, {
                            attempts: 5,
                            jobId: `send-sms-${order.id}-${order.status}`,
                            removeOnFail: true,
                            removeOnComplete: {
                                age: 1 * 60 * 60
                            },
                        });
                    }
                } catch (error) {
                    db.app.logger.error({err: error.message}, 'transport worker error');
                }
            }
        }
        db.on('tp.order:update', on_tporder_status_changed);
        const SyncQueue = db.queue('tp-notify');
        SyncQueue.process(async (job) => {
            try {
                let data = job.data;
                const ServiceProvider = db.getModel('sys.service.provider');
                const provider = await ServiceProvider.get_provider(data.provider);
                if (provider) {
                    let result = await provider.send_sms({
                        phone: data.phone,
                        message: data.message
                    });
                    if (result.error){
                        db.log('system', 'Gửi tin nhắn thất bại: ' + result.error_description, 'tp.send-sms.error', result, data.id);
                    }else{
                        //update thong tin vao
                        db.log('system', 'Gửi tin nhắn thành công', 'tp.send-sms', result, data.id);
                    }
                    
                    return result;
                }
                return true;
            } catch (error) {
                db.log('system', 'Gửi tin nhắn: ' + error.message, 'tp.send-sms.error', { stack: error.stack });
                throw error;
            }
        })
    }
}

module.exports = root;