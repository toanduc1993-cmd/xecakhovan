const moment = require('moment');

async function listen(db) {
    try {
        const Driver = db.getModel('tp.driver');
        const Trip = db.getModel('tp.trip');
        const TripLine = db.getModel('tp.trip.line');
        const Settings = db.getModel('res.setting');
        let provider_id = await Settings.readStr('sys.mattermost.provider');
        const log = db.app.logger;
        const ServiceProvider = db.getModel('sys.service.provider');

        async function notify(trip, id, is_update) {
            if (!id || !trip) return;
            try {
                log.info({ trip: trip.id, id }, 'notify user');
                let driver = await Driver.findById(id);
                if (driver && driver.mattermost_user_id) {
                    const provider = await ServiceProvider.get_provider(provider_id || 'mattermost');
                    let msg = {
                        message: `Bạn đã được thêm vào chuyến #${trip.id}

Thời gian đi: ${moment(trip.planned_date).format('DD/MM/YYYY')} - ${trip.planned_time || ''}

${trip.notes}`,
                    }
                    if (is_update) {
                        msg.message = `Chuyến #${trip.id} đã được cập nhật thông tin.
Thời gian đi: ${moment(trip.planned_date).format('DD/MM/YYYY')} - ${trip.planned_time}

${trip.notes}`
                    }

                    const thread = await provider.send_direct(driver.mattermost_user_id, msg);
                    let orders_info = [];
                    let orders_actions = [];
                    //for each line, send a message
                    for (let line of trip.lines) {
                        let buttons = [];
                        if (line.status == TripLine.statuses.DRAFT.id) {
                            buttons.push({
                                "id": "pick",
                                "name": "Đã lấy",
                                "integration": {
                                    "url": provider.integration_url(),
                                    "context": {
                                        cmd: 'set_tpline_status',
                                        id: line.id,
                                        status: TripLine.statuses.PICKED.id
                                    }
                                }
                            })
                        } else if (line.status == TripLine.statuses.PICKED.id) {
                            text = "Đã giao";
                            data = `set_tpline_status|${line.id}|${TripLine.statuses.DELIVERED.id}`;
                            buttons.push({
                                "id": "delivered",
                                "name": "Đã giao",
                                "integration": {
                                    "url": provider.integration_url(),
                                    "context": {
                                        cmd: 'set_tpline_status',
                                        id: line.id,
                                        status: TripLine.statuses.DELIVERED.id
                                    }
                                }
                            });
                            buttons.push({
                                "id": "delivery_failed",
                                "name": "Giao không thành công",
                                "integration": {
                                    "url": provider.integration_url(),
                                    "context": {
                                        cmd: 'set_tpline_status',
                                        id: line.id,
                                        status: TripLine.statuses.DELIVERY_FAILED.id
                                    }
                                }
                            });
                        } else {
                            continue;
                        }

                        let product_desc = line.order.product_desc.split('\n').map(l => '- ' + l).join('\n');
                        orders_info.push(`${line.order.reference} - ${line.order.code}\nHàng: 
${product_desc}

**${line.order.receiver_phone} - ${line.order.receiver_name}**

Địa chỉ lấy: ${line.order.pickup_address}

Địa chỉ giao: ${line.order.drop_point_address}

COD: ${line.order.cod_amount}

${line.order.notes || ''}`);
                        orders_actions.push({
                            text: 'Cập nhật vận đơn: ' + line.order.code,
                            actions: buttons
                        })
                    }
                    await provider.send_direct(driver.mattermost_user_id, {
                        root_id: thread.id,
                        message: orders_info.join('\n----\n'),
                    });
                    for (let o of orders_actions) {
                        await provider.send_direct(driver.mattermost_user_id, {
                            root_id: thread.id,
                            props: {
                                attachments: [o]
                            }
                        });
                    }
                }
            } catch (error) {
                console.log(error);
            }
        }

        async function handle_trip_change(msg) {
            try {
                let locker = await db.lock('mm-tp-event:' + msg.event_id, 60000);
                try {
                    let trip = await Trip.read([['id', '=', msg.id]]);
                    if (trip && trip.length == 1) {
                        trip = trip[0];
                        if (msg.meta.is_update) {
                            if (msg.meta.changed.includes("driver") || msg.meta.changed.includes("lines")) {
                                notify(trip, trip.driver, msg.meta.changed.includes("lines"))
                            }
                            if ((msg.meta.changed.includes("assistant") || msg.meta.changed.includes("lines")) &&
                                trip.driver != trip.assistant) {
                                notify(trip, trip.assistant, msg.meta.changed.includes("lines"))
                            }
                        } else {
                            notify(trip, trip.driver)
                            if (trip.driver != trip.assistant) {
                                notify(trip, trip.assistant)
                            }
                        }
                    }
                } catch (error) {
                    this.log.error({ error_msg: error.message }, 'mattermost handle trip change error');
                    //throw error;
                } finally {
                    //locker.unlock();
                }
            } catch (error) {

            }
        }
        db.on('tp.trip:change', handle_trip_change);
    } catch (error) {
        console.log(error);
    }
}
async function init(app) {
    listen(app.db);
}

async function generate_actions(TripLine, status, order) {
    let s = parseInt(status);
    if (s == TripLine.statuses.PICKED.id) {
        rs = await Trip.pick(parseInt(id));
        code = rs.order.reference || rs.order.code;
        actions = [
            {
                "id": "delivered",
                "name": "Đã giao",
                "integration": {
                    "url": provider.integration_url(),
                    "context": {
                        cmd: 'set_tpline_status',
                        id,
                        status: TripLine.statuses.DELIVERED.id
                    }
                }
            },
            {
                "id": "delivery_failed",
                "name": "Giao không thành công",
                "integration": {
                    "url": provider.integration_url(),
                    "context": {
                        cmd: 'set_tpline_status',
                        id,
                        status: TripLine.statuses.DELIVERY_FAILED.id
                    }
                }
            },
        ]
    } else if (parseInt(status) == TripLine.statuses.DELIVERED.id) {
        rs = await Trip.deliver(parseInt(id));
        code = rs.order.reference || rs.order.code;
        ephemeral_text = code + ": Đã giao";
    } else if (parseInt(status) == TripLine.statuses.DELIVERY_FAILED.id) {
        rs = await Trip.delivery_failed(parseInt(id));
        code = rs.order.reference || rs.order.code;
        ephemeral_text = code + ": Giao không thành công";
    }

}

const commands = {
    'test': async function (db, data) {
        if (data.context.action == 'update') {
            return {
                update: {
                    message: 'Updated'
                }
            }
        } else {
            return {
                ephemeral: {
                    message: 'ephemeral'
                }
            }
        }
    },
    'set_tpline_status': async function (db, data) {
        try {
            const TripLine = db.getModel('tp.trip.line');
            const Driver = db.getModel('tp.driver');
            const User = db.getModel('user');
            const ServiceProvider = db.getModel('sys.service.provider');
            const Settings = db.getModel('res.setting');
            let provider_id = await Settings.readStr('sys.mattermost.provider');
            const provider = await ServiceProvider.get_provider(provider_id || 'mattermost');

            let driver = await Driver.findOne([['mattermost_user_id', '=', data.user_id]]);
            let user = await User.findOne([['party_id', '=', driver.id]]);
            //allow access to all storer
            db.app.auth.grant(user, 'wh_all_storer');
            const Trip = db.getModel('tp.trip', { user });
            const {
                id,
                status
            } = data.context;
            let rs;
            let actions = [];
            let ephemeral_text;
            let text;
            const line = await TripLine.findById(id);
            const flow = TripLine.check_flow(line.status, status);
            if (flow) {
                line.status = status;
                if (status == TripLine.statuses.PICKED.id) {
                    rs = await Trip.pick(parseInt(id));
                    ephemeral_text = `Cập nhật thành công ${rs.order.code}: Đã lấy`;
                } else if (status == TripLine.statuses.DELIVERED.id) {
                    rs = await Trip.deliver(parseInt(id));
                    ephemeral_text = `Cập nhật thành công ${rs.order.code}: Đã giao`;
                } else if (status == TripLine.statuses.DELIVERY_FAILED.id) {
                    rs = await Trip.delivery_failed(parseInt(id));
                    ephemeral_text = `Cập nhật thành công ${rs.order.code}: Giao không thành công`;
                } else {
                    throw new Error('Bad request')
                }
                text = `Cập nhật ${rs.order.code} - ${rs.order.reference}`;
            } else {
                const TpOrder = db.getModel('tp.order', { user: {admin: true, username: 'sys'} });
                const order = await TpOrder.findById(line.tporder);
                text = `Cập nhật ${order.code} - ${order.reference}`;
            }
            if (line.status == TripLine.statuses.PICKED.id) {
                actions = [
                    {
                        "id": "delivered",
                        "name": "Đã giao",
                        "integration": {
                            "url": provider.integration_url(),
                            "context": {
                                cmd: 'set_tpline_status',
                                id,
                                status: TripLine.statuses.DELIVERED.id
                            }
                        }
                    },
                    {
                        "id": "delivery_failed",
                        "name": "Giao không thành công",
                        "integration": {
                            "url": provider.integration_url(),
                            "context": {
                                cmd: 'set_tpline_status',
                                id,
                                status: TripLine.statuses.DELIVERY_FAILED.id
                            }
                        }
                    },
                ]
            }
            if (actions.length > 0) {
                return {
                    update: {
                        props: {
                            attachments: [
                                {
                                    text: text,
                                    actions
                                }
                            ]
                        }
                    },
                    ephemeral_text,
                }
            } else {
                return {
                    update: {
                        message: 'Hoàn thành',
                        props: {}
                    },
                    ephemeral_text
                }
            }
        } catch (error) {
            console.log(error);
            db.log('system', error.message, `mattermost.webhook.error`, { stack: error.stack, data: data });
            return {
                ephemeral_text: error.message
            }
        }
    },
}

var ctrl = {
    init,
    callback: async (req, res, next) => {
        const log = req.db.app.logger;
        try {
            //validate token for security
            log.debug({ body: req.body }, 'mattermost webhook');
            //validate token
            const ServiceProvider = req.db.getModel('sys.service.provider');
            const Settings = req.db.getModel('res.setting');
            let provider_id = await Settings.readStr('sys.mattermost.provider');
            const provider = await ServiceProvider.get_provider(provider_id || 'mattermost');
            if (req.params.token != provider.webhook_token()){
                return res.json({
                    ephemeral_text: "Invalid token"
                })
            }
            try {
                if (req.body.context){
                    const cmd = req.body.context.cmd;
                        if (commands[cmd]) {
                        let rs = await commands[cmd](req.db, req.body);
                        return res.json(rs);
                    }
                }
            } catch (error) {
                return res.json({
                    ephemeral_text: error.message
                })
            }
            res.json({
                ephemeral_text: "ACK"
            })
        } catch (error) {
            log.error({ stack: error.stack, data: error.data }, error.message);
            req.db.log('system', error.message, `mattermost.webhook.error`, { stack: error.stack, data: error.data });
            res.json({
                ephemeral_text: 'Sorry, i am feeling not good'
            });
        }
    }
};

module.exports = ctrl;
