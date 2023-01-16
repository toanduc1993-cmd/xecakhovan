const moment = require('moment');
const got = require('got');

async function send_command(token, command, message){
    try {
        if (!token){
            return;
        }
        const resp = await got.post(`https://api.telegram.org/bot${token}/${command}`, {
            json: message
        }).json();
        return resp;
    } catch (error) {
        console.log(`https://api.telegram.org/bot${token}/${command}`)
        console.log(error);
        console.log(message);
        //throw error;
    }
}

async function send_message(token, message){
    return send_command(token, 'sendMessage', message);
}
async function answer_callback(token, message){
    return send_command(token, 'answerCallbackQuery', message);
}
async function listen(db){
    try {
        const Driver = db.getModel('tp.driver');
        const Trip = db.getModel('tp.trip');
        const TripLine = db.getModel('tp.trip.line');
        const Settings = db.getModel('res.setting');
        let token = await Settings.readStr('sys.telegram.token');
        const log = db.app.logger;

        async function notify(trip, id, is_update){
            if (!id || !trip) return;
            try {
                log.info({trip: trip.id, id}, 'notify user');
                let driver = await Driver.findById(id);
                if (driver && driver.telegram_group){
                    let msg = {
                        chat_id: driver.telegram_group,
                        text: `Bạn được thêm vào chuyến #${trip.id}
Thời gian đi: ${moment(trip.planned_date).format('DD/MM/YYYY')} - ${trip.planned_time}
----
${trip.notes}`,
                        reply_markup: {
                            inline_keyboard: [[
                                {text: 'Xem chi tiết', callback_data: `viewtrip|${trip.id}`}
                            ]]
                        }
                    }
                    if (is_update){
                        msg.text = `Chuyến #${trip.id} đã được cập nhật thông tin.
Thời gian đi: ${moment(trip.planned_date).format('DD/MM/YYYY')} - ${trip.planned_time}
----
${trip.notes}`
                    }
                    send_message(token, msg);

                    //for each line, send a message
                    for(let line of trip.lines){
                        let text = "";
                        let data = "";
                        if (line.status == TripLine.statuses.DRAFT.id){
                            text = "Đã lấy";
                            data = `set_tpline_status|${line.id}|${TripLine.statuses.PICKED.id}`;
                        }else if (line.status == TripLine.statuses.PICKED.id){
                            text = "Đã giao";
                            data = `set_tpline_status|${line.id}|${TripLine.statuses.DELIVERED.id}`;
                        }else{
                            continue;
                        }
                        send_message(token, {
                            chat_id: driver.telegram_group,
                            text: `${line.order.reference}\nHàng: 
${line.order.product_desc}
----
${line.order.receiver_phone} - ${line.order.receiver_name}

Địa chỉ lấy: ${line.order.pickup_address}

Địa chỉ giao: ${line.order.drop_point_address}

COD: ${line.order.cod_amount}
----
${line.order.notes || ''}
http://app.liberico.vn/admin/transport/trip/driver-view`,
                            reply_markup: {
                                inline_keyboard: [[
                                    {text, callback_data: data}
                                ]]
                            }
                        })
                    }
                }
            } catch (error) {
                console.log(error);
            }
        }

        async function handle_trip_change(msg){
            log.info(msg, 'New message');
            let trip = await Trip.read([['id', '=', msg.id]]);
            if (trip && trip.length == 1){
                trip = trip[0];
                if (msg.meta.is_update){
                    if (msg.meta.changed.includes("driver") || msg.meta.changed.includes("lines")){
                        notify(trip, trip.driver, msg.meta.changed.includes("lines"))
                    }
                    if ((msg.meta.changed.includes("assistant")  || msg.meta.changed.includes("lines")) && 
                        trip.driver != trip.assistant){
                        notify(trip, trip.assistant, msg.meta.changed.includes("lines"))
                    }
                }else{
                    notify(trip, trip.driver)
                    if (trip.driver != trip.assistant){
                        notify(trip, trip.assistant)
                    }
                }
            }
        }

        const Noti = db.getModel('sys.notification');
        const Pref = db.getModel('user.preference');
        async function handle_notification(msg){
            let noti = await Noti.findById(msg.id);
            let use_tele = await Pref.first([['userid', '=', noti.receiver], ['pkey', '=', 'notify_telegram']]);
            if (use_tele && use_tele.pvalue == 'true'){
                let telegram_id = await Pref.first([['userid', '=', noti.receiver], ['pkey', '=', 'telegram_id']]);
                if (telegram_id){
                    send_message(token, {chat_id: telegram_id.pvalue, text: `${noti.message}\n${noti.target_url}`});
                }
            }
        }
        db.on('tp.trip:change', handle_trip_change);
        db.on('sys.notification:create', handle_notification);
        db.on('res.setting:change', async (msg) => {
            if (msg.id == 'sys.telegram.token'){
                token = await Settings.readStr('sys.telegram.token');
            }
        });
    } catch (error) {
        console.log(error);
    }
}

async function handle_message(req, token, message){
    try {
        //message.text is the username.
        let command = await req.db.redis.get(`telegram:${message.chat.id}:command`);
        if (command == 'register'){
            let username = message.text.trim();
            const User = req.db.getModel('user');
            const Preference = req.db.getModel('user.preference');
            let user = await User.first([['username', '=', username]]);
            if (user){
                await Preference.write({
                    userid: user.id,
                    pkey: 'telegram_registering',
                    pvalue: `${message.from.id}:${message.from.first_name} ${message.from.last_name}`
                })
                await req.db.redis.set(`telegram:${message.chat.id}:command`, '');
                send_message(token, {chat_id: message.chat.id, text: 'Đã tạo yêu cầu thành công. Hãy đăng nhập trên lilog, vào trang profile, bấm chấp nhận yêu cầu.'})
            }else{
                send_message(token, {chat_id: message.chat.id, text: 'Không tim thấy tên đăng nhập'});
            }
        }else{
            send_message(token, {chat_id: message.chat.id, text: 'Xin lỗi, Tôi không hiểu'});
        }
    } catch (error) {
        send_message(token, {chat_id: message.chat.id, text: 'Không thể xử lý yêu cầu bây giờ'});
    }
}

const commands = {
    'chatid': function(token, message){
        send_message(token, {
            chat_id: message.chat.id, text: `Your id is: ${message.chat.id}`
        })
    },
    'start': function(token, message){
        send_message(token, {
            chat_id: message.chat.id, text: `Your id is: ${message.chat.id}`
        })
    },
    'register': function(token, message, req){
        req.db.redis.set(`telegram:${message.chat.id}:command`, 'register').then(e => {console.log(e)});
        send_message(token, {
            chat_id: message.chat.id, text: `Send me your Lilog username`
        })
    },
    'set_tpline_status': async function(token, db, query, data){
        try {
            const TripLine = db.getModel('tp.trip.line');
            const Driver = db.getModel('tp.driver');
            const User = db.getModel('user')
            let driver = await Driver.findOne([['telegram_group', '=', query.from.id]]);
            let user = await User.findOne([['party_id', '=', driver.id]]);
            //allow access to all storer
            db.app.auth.grant(user, 'wh_all_storer');
            const Trip = db.getModel('tp.trip', {user});
            const [id, status] = data;
            let rs;
            let button_text = '', callback_data = '';
            if (parseInt(status) == TripLine.statuses.PICKED.id){
                rs = await Trip.pick(parseInt(id));
                let code = rs.order.reference || rs.order.code;
                button_text = code + " -> Đã giao";
                callback_data = `set_tpline_status|${id}|${TripLine.statuses.DELIVERED.id}`;
                //chuyen button text sang trang thai moi
            }else if (parseInt(status) == TripLine.statuses.DELIVERED.id){
                rs = await Trip.deliver(parseInt(id));
                let code = rs.order.reference || rs.order.code;
                button_text = code + ": Đã giao";
                callback_data = 'pass';
            }else{
                throw new Error('Bad request')
            }

            const message = query.message;
            for(let row of message.reply_markup.inline_keyboard){
                for(let button of row){
                    if (button.callback_data == query.data){
                        button.callback_data = callback_data;
                        button.text = button_text;
                        break;
                    }
                }
            }
            //reply
            answer_callback(token, {callback_query_id: query.id, text: 'Cập nhật trạng thái thành công'});
            send_command(token, 'editMessageReplyMarkup', {
                chat_id: message.chat.id,
                message_id: message.message_id,
                reply_markup: message.reply_markup
            })
        } catch (error) {
            console.log(error);
            answer_callback(token, {callback_query_id: query.id, text: error.message});
        }
    },
    'viewtrip': async function(token, db, query, data){
        try {
            const TripLine = db.getModel('tp.trip.line');
            let lines = await TripLine.search([['trip', '=', parseInt(data[0])]], {
                includes: ['tporder'],
                fields: ['tp_trip_line.*', 'tporder.code', 'tporder.reference']
            });

            let buttons = lines.filter(l => l.status == TripLine.statuses.DRAFT.id ||
                    l.status == TripLine.statuses.PICKED.id
                ).map(l => {
                    let status = l.status == TripLine.statuses.DRAFT.id ? TripLine.statuses.PICKED.id : TripLine.statuses.DELIVERED.id;
                return {
                    text: l.tporder_reference + ' -> ' + (status == TripLine.statuses.PICKED.id ? 'Đã lấy' : 'Đã giao'),
                    callback_data: `set_tpline_status|${l.id}|${status}`,
                }
            })
            if (buttons.length > 0){
                answer_callback(token, {
                    callback_query_id: query.id,
                    text: 'Chọn đơn hàng để chuyển trạng thái'
                });
                let markup = [];
                for(let i=0; i<buttons.length; i+=2){
                    if (buttons[i] && buttons[i+1]){
                        markup.push([buttons[i], buttons[i+1]]);
                    }else if (buttons[i]){
                        markup.push([buttons[i]]);
                    }
                }
                send_message(token, {
                    chat_id: query.message.chat.id,
                    text: 'Chọn đơn hàng để chuyển trạng thái',
                    reply_markup: {
                        inline_keyboard: markup
                    }
                })
            }else{
                answer_callback(token, {
                    callback_query_id: query.id,
                    text: 'Chuyến này chưa có đơn hàng nào'
                });
            }
        } catch (error) {
            console.log('error', error);
            answer_callback(token, {callback_query_id: query.id, text: 'Error'})
        }
    }
}

var ctrl = {
    listen,
    callback: async (req, res, next) => {
        let Settings = req.db.getModel('res.setting');
        let callback_token = await Settings.readStr('sys.telegram.callback_token');
        if (req.params.token != callback_token){
            return res.send('');
        }

        let token = await Settings.readStr('sys.telegram.token');
        if (req.body.message){
            let message = req.body.message;
            if (message.entities && Array.isArray(message.entities)){
                for(let entity of req.body.message.entities){
                    if (entity.type == 'bot_command'){
                        let matches = message.text.substr(entity.offset, entity.length).match(/\/([a-z0-9_A-Z]{1,32})/);
                        if (Array.isArray(matches) && matches[1]){
                            let cmd = matches[1];
                            if (commands[cmd]){
                                commands[cmd](token, message, req);
                            }
                        }
                    }
                }
            }else{
                console.log('message', message.text);
                handle_message(req, token, message);
            }
        }else if (req.body.callback_query){
            //handle button click.
            let query = req.body.callback_query;
            let data = query.data.split('|');
            let cmd = data.shift();
            if (commands[cmd]){
                commands[cmd](token, req.db, query, data);
            }else{
                answer_callback(token, {callback_query_id: query.id});
            }
        }
        res.send("True");
    }
};

module.exports = ctrl;
