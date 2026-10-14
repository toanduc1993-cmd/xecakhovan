const moment = require('moment');
const axios = require('axios');
const {attachmentKey} = require('template-core/services/storage');

let log;

async function send_command(token, command, message){
    try {
        if (!token || message.chat_id == '0'){
            log.warn({message}, 'telegram message cannot be sent');
            return;
        }
        const response = await axios.post(`https://api.telegram.org/bot${token}/${command}`, message);
        return response.data;
    } catch (error) {
        let err = new Error(error.message);
        err.data = {
            command,
            message,
            response: error.response ? error.response.data : {}
        }
        log.error({err: err.message, message: JSON.stringify(message)}, 'telegram error');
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
        log = db.app.logger;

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
                    await send_message(token, msg);

                    //for each line, send a message
                    for(let line of trip.lines){
                        let text = "";
                        let data = "";
                        let buttons = [];
                        if (line.status == TripLine.statuses.DRAFT.id){
                            text = "Đã lấy";
                            data = `set_tpline_status|${line.id}|${TripLine.statuses.PICKED.id}`;
                            buttons.push([{text, callback_data: data}])
                        }else if (line.status == TripLine.statuses.PICKED.id){
                            text = "Đã giao";
                            data = `set_tpline_status|${line.id}|${TripLine.statuses.DELIVERED.id}`;
                            buttons.push([{text, callback_data: data}]);
                            buttons.push([{text: "Giao không thành công", callback_data: `set_tpline_status|${line.id}|${TripLine.statuses.DELIVERY_FAILED.id}`}]);
                        }else{
                            continue;
                        }
                        await send_message(token, {
                            chat_id: driver.telegram_group,
                            text: `${line.order.reference} - ${line.order.code}\nHàng: 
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
                                inline_keyboard: buttons
                            }
                        })
                    }
                }
            } catch (error) {
                log.error({err: error.message}, 'telegram error');
            }
        }

        async function handle_trip_change(msg){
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
        //db.on('tp.trip:change', handle_trip_change);
        db.on('sys.notification:create', handle_notification);
        db.on('res.setting:change', async (msg) => {
            if (msg.id == 'sys.telegram.token'){
                token = await Settings.readStr('sys.telegram.token');
            }
        });
    } catch (error) {
        log.error({err: error.message}, 'telegram error');
    }
}

async function init(app){
    const Settings = app.db.getModel('res.setting');
    app.db.on('sys.notify-telegram', async (msg) => {
        let token = await Settings.readStr('sys.telegram.token');
        await send_message(token, msg);
    });
}

const Jimp = require('jimp');
const fs = require('fs'), path = require('path');
const QrCode = require('qrcode-reader');
async function qr_decode(file){
    const image = await Jimp.read(file);
    return new Promise((resolve, reject) => {
        var qr = new QrCode();
        qr.callback = function(err, value) {
            if (err) {
                log.error({err: err.message}, 'telegram error');
                resolve(null); //khong co hoac khong check duoc qr code
            }else{
                resolve(value.result);
            }
        };
        qr.decode(image.bitmap);
    })
}

async function handle_photo(req, token, message){
    //take the biggest file.
    let photos = message.photo.sort((a, b) => b.file_size - a.file_size);
    let photo = await send_command(token, 'getFile', {file_id: photos[0].file_id});
    if (photo && photo.ok){
        const tmpdir = await req.db.app.fs.mk_tmp();
        const file_path = path.join(tmpdir, photo.result.file_unique_id + path.extname(photo.result.file_path));
        const response = await axios({
            method: "get",
            url: `https://api.telegram.org/file/bot${token}/${photo.result.file_path}`,
            responseType: "stream",
        });
        const ws = fs.createWriteStream(file_path);
        response.data.pipe(ws);
        ws.on('finish', async () => {
            try{
                const User = req.db.getModel('user');
                const Driver = req.db.getModel('tp.driver');
                let driver = await Driver.findOne([['telegram_group', '=', message.from.id]]);
                let user = await User.findOne([['party_id', '=', driver.id]]);
                const Notes = req.db.getModel('res.notes', {user});
                const Inv = req.db.getModel('wh.inventory', {user: {admin: true}});
                const TPOrder = req.db.getModel('tp.order', {user: {admin: true}});
                
                const qr = await qr_decode(file_path);
                async function process_orders(orders, file_path){
                    if (orders.length == 1){
                        //create notes for this orders.
                        // XECA (ADR XK-0007): lưu qua app.storage (đĩa local hoặc object storage)
                        const {url: file} = await req.db.app.storage.put(attachmentKey(path.basename(file_path)), {file: file_path});
                        await Notes.write({
                            oid: 'tp.order:' + orders[0].id,
                            content: `![${path.basename(file)}](${file})`,
                        }, { 
                            url: {name: 'tp-orders-form', params: {id: orders[0].id}}
                        });
                        send_message(token, {chat_id: message.chat.id, text: `Photo uploaded to ${orders[0].code}`});
                    }else{
                        //prompt user to search for tp
                        send_message(token, {chat_id: message.chat.id, text: `Không thể xác định được vận đơn đã chụp. Hãy chụp lại và Nhập mã vận đơn vào caption.`});
                    }
                }

                if (qr){
                    let url = new URL(qr);
                    if (url.protocol == 'lilog:' && url.searchParams.has('inv')){
                        let orders = await Inv.find_tp_orders(url.searchParams.get('inv'));
                        if (orders.length == 0 && message.caption){
                            orders = await TPOrder.search([['code', 'ilike', message.caption]], {limit: 5});
                        }
                        process_orders(orders, file_path);
                    }
                }else{
                    if (message.caption){
                        const orders = await TPOrder.search([['code', 'ilike', message.caption]], {limit: 5});
                        process_orders(orders, file_path);
                    }else{
                        send_message(token, {chat_id: message.chat.id, text: `Không thể xác định được vận đơn đã chụp. Hãy chụp lại và Nhập mã vận đơn vào caption.`});
                    }
                }
            }catch(e){
                log.error({err: e.message}, 'telegram error');
            }
        })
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
            //xu ly photo upload
            if (message.photo){
                await handle_photo(req, token, message);
            }else{
                send_message(token, {chat_id: message.chat.id, text: 'Xin lỗi, Tôi không hiểu'});
            }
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
        req.db.redis.set(`telegram:${message.chat.id}:command`, 'register').then(() => {}).catch(e => { log.error({err: e.message}, 'telegram redis set failed'); });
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
            const message = query.message;
            if (parseInt(status) == TripLine.statuses.PICKED.id){
                rs = await Trip.pick(parseInt(id));
                let code = rs.order.reference || rs.order.code;
                button_text = code + " -> Đã giao";
                callback_data = `set_tpline_status|${id}|${TripLine.statuses.DELIVERED.id}`;

                message.reply_markup.inline_keyboard.push([
                    {text: code + " -> Giao không thành công", callback_data: `set_tpline_status|${id}|${TripLine.statuses.DELIVERY_FAILED.id}`}
                ])
                //chuyen button text sang trang thai moi
            }else if (parseInt(status) == TripLine.statuses.DELIVERED.id){
                rs = await Trip.deliver(parseInt(id));
                let code = rs.order.reference || rs.order.code;
                button_text = code + ": Đã giao";
                callback_data = 'pass';
            }else if (parseInt(status) == TripLine.statuses.DELIVERY_FAILED.id){
                rs = await Trip.delivery_failed(parseInt(id));
                let code = rs.order.reference || rs.order.code;
                button_text = code + ": Giao không thành công";
                callback_data = 'pass';
            }else{
                throw new Error('Bad request')
            }
            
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
            log.error({err: error.message}, 'telegram error');
            db.log('system', error.message, `telegram.api.error`, {stack: error.stack, data: data, query});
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

            let buttons = [];
            lines.filter(l => l.status == TripLine.statuses.DRAFT.id ||
                    l.status == TripLine.statuses.PICKED.id
                ).map(l => {
                    let status = l.status == TripLine.statuses.DRAFT.id ? TripLine.statuses.PICKED.id : TripLine.statuses.DELIVERED.id;
                    let code = l.tporder_reference || l.tporder_code;
                    if (status == TripLine.statuses.PICKED.id){
                        buttons.push([{text: `${code} -> Đã lấy`, callback_data: `set_tpline_status|${l.id}|${status}`}]);
                    }else{
                        buttons.push([{text: `${code} -> Đã giao`, callback_data: `set_tpline_status|${l.id}|${status}`}]);
                        buttons.push([{text: `${code} -> Giao không thành công`, callback_data: `set_tpline_status|${l.id}|${TripLine.statuses.DELIVERY_FAILED.id}`}]);
                    }
            })

            if (buttons.length > 0){
                answer_callback(token, {
                    callback_query_id: query.id,
                    text: 'Chọn đơn hàng để chuyển trạng thái'
                });
                send_message(token, {
                    chat_id: query.message.chat.id,
                    text: 'Chọn đơn hàng để chuyển trạng thái',
                    reply_markup: {
                        inline_keyboard: buttons
                    }
                })
            }else{
                answer_callback(token, {
                    callback_query_id: query.id,
                    text: 'Chuyến này chưa có đơn hàng nào'
                });
            }
        } catch (error) {
            log.error({err: error.message}, 'telegram error');
            answer_callback(token, {callback_query_id: query.id, text: 'Error'})
        }
    }
}

const ctrl = {
    init,
    listen,
    callback: async (req, res, next) => {
        let cat = 'api';
        const log = req.db.app.logger;
        try {
            let Settings = req.db.getModel('res.setting');
            let callback_token = await Settings.readStr('sys.telegram.callback_token');
            if (req.params.token != callback_token){
                return res.send('');
            }

            let token = await Settings.readStr('sys.telegram.token');
            if (req.body.message){
                let message = req.body.message;
                log.info(message, 'telegram message');
                if (message.entities && Array.isArray(message.entities)){
                    for(let entity of req.body.message.entities){
                        if (entity.type == 'bot_command'){
                            let matches = message.text.substr(entity.offset, entity.length).match(/\/([a-z0-9_A-Z]{1,32})/);
                            if (Array.isArray(matches) && matches[1]){
                                let cmd = matches[1];
                                cat += "." + cmd;
                                if (commands[cmd]){
                                    commands[cmd](token, message, req);
                                }
                            }
                        }
                    }
                }else{
                    handle_message(req, token, message);
                }
            }else if (req.body.callback_query){
                //handle button click.
                log.info(req.body.callback_query, 'telegram callback query');
                let query = req.body.callback_query;
                let data = query.data.split('|');
                let cmd = data.shift();
                if (commands[cmd]){
                    cat += "." + cmd;
                    commands[cmd](token, req.db, query, data);
                }else{
                    cat += ".answer-callback";
                    answer_callback(token, {callback_query_id: query.id});
                }
            }
            log.info('telegram answered');
            res.send("True");
        } catch (error) {
            log.error({stack: error.stack, data: error.data}, error.message);
            req.db.log('system', error.message, `telegram.${cat}.error`, {stack: error.stack, data: error.data});
            res.send("True");
        }
    }
};

module.exports = ctrl;
