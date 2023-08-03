const ejs = require('ejs');
const root = {
    listen: async function(db){
        async function on_tporder_status_changed(data){
            if (data.meta.changed.includes('status')){
                try {
                    const TpOrder = db.getModel('tp.order', {user: {admin: true}});
                    const Noti = db.getModel('tp.notification');
                    const order = (await TpOrder.read([['id', '=', data.id]]))[0];
                    let noti = await Noti.first([['owner', '=', order.owner], ['status', '=', order.status]]);
                    if (!noti){
                        noti = await Noti.first([['owner', '=', 'NULL'], ['status', '=', order.status]]);
                    }
                    if (noti){
                        //TODO: phụ thuộc vào đơn vị vận chuyển nữa.
                        await db.createJob('tp-notify', {
                            provider: noti.provider,
                            phone: order.receiver_phone,
                            message: ejs.render(noti.template, order),
                        }, {
                            attempts: 5,
                            jobId: `send-sms-${order.id}-${order.status}`,
                            removeOnFail: true,
                            removeOnComplete: true,
                        });
                    }
                } catch (error) {
                    console.log(error);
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
                if (provider){
                    return provider.send_sms({
                        phone: data.phone,
                        message: data.message
                    });
                }
                return true;
            } catch (error) {
                db.log('system', 'Gửi tin nhắn: ' + error.message, 'tp.send-sms', {stack: error.stack});
                throw error;
            }
        })
    }
}

module.exports = root;