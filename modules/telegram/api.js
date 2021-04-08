const core = require('template-core'), 
stringify = require('csv-stringify'),
moment = require('moment');
const got = require('got');

async function send_message(token, message){
    try {
        const resp = await got.post(`https://api.telegram.org/bot${token}/sendMessage`, {
            json: message
        }).json();
        return resp;
    } catch (error) {
        throw error;
    }
}
async function answer_callback(token, message){
    try {
        const resp = await got.post(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
            json: message
        }).json();
        return resp;
    } catch (error) {
        throw error;
    }
}
async function listen(db){
    try {
        const Driver = db.getModel('tp.driver');
        const Trip = db.getModel('tp.trip');
        const Settings = db.getModel('res.setting');
        const token = await Settings.readStr('sys.telegram.token')

        async function notify(trip, id){
            try {
                let driver = await Driver.findById(id);
                if (driver && driver.telegram_group){
                    let msg = {
                        chat_id: driver.telegram_group,
                        text: 'Bạn được thêm vào chuyến #' + trip.id,
                        reply_markup: {
                            inline_keyboard: [[
                                {text: 'Xem chi tiết', callback_data: `viewtrip|${trip.id}`}
                            ]]
                        }
                    }
                    send_message(token, msg);
                }
            } catch (error) {
                
            }
        }

        async function handle_trip_change(channel, data){
            if (channel == 'tp.trip:change'){
                let msg = JSON.parse(data);
                let trip = await Trip.findById(msg.id);
                if (msg.meta.is_update){
                    if (msg.meta.changed.includes("driver")){
                        notify(trip, trip.driver)
                    }
                    if (msg.meta.changed.includes("assistant")){
                        notify(trip, trip.assistant)
                    }
                }else{
                    notify(trip, trip.driver)
                    notify(trip, trip.assistant)
                }
            }
            console.log('event changed', channel, data);
        }
        db.on('message', handle_trip_change);
    } catch (error) {
        console.log(error);
    }
}

const commands = {
    'chatid': function(token, message){
        send_message(token, {
            chat_id: message.chat.id, text: `Your id is: ${message.chat.id}`
        })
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
            console.log(req.body.message);
            let message = req.body.message;
            for(let entity of req.body.message.entities){
                if (entity.type == 'bot_command'){
                    let matches = message.text.substr(entity.offset, entity.length).match(/\/([a-z0-9_A-Z]{1,32})/);
                    if (Array.isArray(matches) && matches[1]){
                        let cmd = matches[1];
                        if (commands[cmd]){
                            commands[cmd](token, message);
                        }
                    }
                }
            }
        }else if (req.body.callback_query){
            //handle button click.
            let query = req.body.callback_query;
            console.log(query);
            answer_callback(token, {callback_query_id: query.id});
        }
        res.send("True");
    }
};

module.exports = ctrl;
